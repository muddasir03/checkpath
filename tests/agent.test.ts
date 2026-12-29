import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { claude, MODEL } from '../src/agent/claude.ts';
import type { Decide, Decision } from '../src/agent/decision.ts';
import type { Limits } from '../src/agent/runAgent.ts';
import { isPaymentPage } from '../src/journey/payment.ts';
import { runJourney } from '../src/journey/run.ts';

let shop: ViteDevServer;
let shopUrl: string;
let outputDir: string;

beforeAll(async () => {
  shop = await createServer({ configFile: 'demo-shop/vite.config.ts', server: { port: 0 } });
  await shop.listen();
  shopUrl = shop.resolvedUrls!.local[0]!;
  outputDir = await mkdtemp(join(tmpdir(), 'checkpath-agent-'));
});

afterAll(async () => {
  await shop?.close();
  if (outputDir) await rm(outputDir, { recursive: true, force: true });
});

const act = (
  action: Decision['action'],
  role: Decision['role'],
  name: string,
  value: Decision['value'] = 'none',
): Decision => ({ action, role, name, value, task: name });

const toCheckout = [
  act('activate', 'button', 'Add to cart'),
  act('activate', 'button', 'View cart'),
  act('activate', 'button', 'Checkout'),
];
const finish = [
  act('fill', 'textbox', 'Email', 'email'),
  act('choose', 'radio', 'Standard delivery'),
  act('activate', 'button', 'Continue to payment'),
];
const giveUp = act('give_up', 'none', '');

/** A stand-in model that follows a list, and records what it was told. */
function scripted(decisions: Decision[], costUsd = 0) {
  const seen: { page: string; history: string[] }[] = [];
  const decide: Decide = async ({ page, history }) => {
    seen.push({ page, history: [...history] });
    return { decision: decisions[seen.length - 1] ?? giveUp, costUsd };
  };
  return { decide, seen };
}

const run = (decide: Decide, query = '', limits?: Partial<Limits>) =>
  runJourney({
    url: shopUrl + query,
    goal: 'Buy one cup',
    outputDir: join(outputDir, 'run'),
    agent: { decide, limits: { patienceMs: 500, ...limits } },
  });

describe('a journey steered by a model', () => {
  it('passes when code sees the payment page, without asking the model again', async () => {
    const model = scripted([...toCheckout, ...finish]);
    const result = await run(model.decide);

    expect(result.error).toBeUndefined();
    expect(result.status).toBe('passed');
    expect(model.seen).toHaveLength(6);
  });

  it('shows the model what is already filled in and selected', async () => {
    const model = scripted([...toCheckout, finish[0]!, finish[1]!]);
    await run(model.decide);

    const page = model.seen.at(-1)!.page;
    expect(page).toContain('textbox "Email" contains "test@example.com"');
    expect(page).toContain('radio "Standard delivery" (selected)');
  });

  it('is blocked, with the cause, when only a mouse can use the control', async () => {
    const result = await run(scripted([...toCheckout, ...finish]).decide, '?fault=delivery');

    expect(result.status).toBe('blocked');
    expect(result.blockedAt?.selector).toBe('fieldset > div:nth-of-type(2)');
  });

  it('will not press a button that has no name, even if the model asks', async () => {
    const press = act('activate', 'button', '');
    const model = scripted([...toCheckout.slice(0, 2), press, press]);
    const result = await run(model.decide, '?fault=unnamed-button', { maxActions: 4 });

    expect(result.status).not.toBe('passed');
    expect(model.seen[3]?.history.at(-1)).toContain('it has no name');
  });

  it('proves a nameless button is the barrier before blaming it', async () => {
    const model = scripted([
      ...toCheckout.slice(0, 2),
      giveUp,
      // The retest, where the button has been given a name.
      ...toCheckout.slice(0, 2),
      act('activate', 'button', 'Continue'),
      ...finish,
    ]);
    const result = await run(model.decide, '?fault=unnamed-button');

    expect(result.status).toBe('blocked');
    expect(result.blockedAt?.selector).toBe('main > button');
    expect(result.suggestedFix?.retest).toBe('passed');
    expect(result.suggestedFix?.detail).toContain('stand-in');
  });

  it('stays an error when naming the button does not help', async () => {
    const result = await run(scripted(toCheckout.slice(0, 2)).decide, '?fault=unnamed-button');

    expect(result.status).toBe('error');
    expect(result.blockedAt).toBeUndefined();
  });

  it('is blocked when a real control cannot be reached', async () => {
    const result = await run(scripted([...toCheckout, ...finish]).decide, '?fault=keyboard-trap');

    expect(result.status).toBe('blocked');
  });

  it.each([
    ['plain text', act('activate', 'button', 'Price: €12.00')],
    ['something that is not there', act('activate', 'button', 'Subscribe')],
    ['the wrong role', act('activate', 'link', 'Add to cart')],
  ])('never blames the shop when the model asks for %s', async (_, mistake) => {
    const model = scripted([mistake]);
    const result = await run(model.decide);

    expect(result.status).toBe('error');
    expect(result.blockedAt).toBeUndefined();
    expect(model.seen[1]!.history[0]).toContain('not done');
  });

  it('refuses to order, whatever the model says', async () => {
    const model = scripted([
      act('activate', 'button', 'Place order'),
      act('activate', 'link', 'Complete checkout'),
    ]);
    const result = await run(model.decide);

    expect(model.seen[1]!.history[0]).toContain('forbidden');
    expect(model.seen[2]!.history[1]).toContain('forbidden');
    expect(result.steps).toEqual([]);
  });

  it('stops at the action limit', async () => {
    const model = scripted([...toCheckout, ...finish]);
    const result = await run(model.decide, '', { maxActions: 2 });

    expect(result.status).toBe('error');
    expect(result.error).toContain('2 actions');
  });

  it('stops at the spending limit', async () => {
    const model = scripted([...toCheckout, ...finish], 0.06);
    const result = await run(model.decide, '', { maxCostUsd: 0.1 });

    expect(result.error).toContain('spending limit');
    expect(result.ai).toEqual({ calls: 2, costUsd: 0.12 });
  });
});

describe('isPaymentPage', () => {
  const heading = (name: string, level: number) => ({
    role: 'heading',
    name,
    level,
    disabled: false,
  });

  it('accepts a main heading or an address that says payment', () => {
    expect(isPaymentPage('http://localhost/', [heading('Payment', 1)])).toBe(true);
    expect(isPaymentPage('http://localhost/checkout/abc/payment', [])).toBe(true);
  });

  it('is not fooled by a payment section on a longer page', () => {
    expect(isPaymentPage('http://localhost/checkout', [heading('Payment', 2)])).toBe(false);
    expect(isPaymentPage('http://localhost/', [heading('Payment options', 1)])).toBe(false);
  });
});

describe('the Claude adapter', () => {
  const reply = (stop_reason: string) => {
    let sent: Record<string, unknown> = {};
    const create = async (request: Record<string, unknown>) => {
      sent = request;
      return {
        stop_reason,
        content: [{ type: 'text', text: JSON.stringify(giveUp) }],
        usage: { input_tokens: 1_000_000, output_tokens: 1_000_000 },
      };
    };
    const decide = claude({ messages: { create } } as never);
    return { decide, request: () => sent };
  };
  const question = { goal: 'Buy one cup', page: 'button "Add to cart"', history: [] };

  it('asks the chosen model and works out the cost', async () => {
    const model = reply('end_turn');
    expect(await model.decide(question)).toEqual({ decision: giveUp, costUsd: 0.6 });
    expect(model.request().model).toBe(MODEL);
  });

  it('says what to do when there is no key', async () => {
    const create = async () => {
      throw new Error('Could not resolve authentication method.');
    };
    const decide = claude({ messages: { create } } as never);

    await expect(decide(question)).rejects.toThrow('add ANTHROPIC_API_KEY');
  });

  it.each(['refusal', 'max_tokens'])('treats %s as a tool failure', async (reason) => {
    await expect(reply(reason).decide(question)).rejects.toThrow(reason);
  });
});
