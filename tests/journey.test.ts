import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { createServer as createNetServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runJourney } from '../src/journey/run.ts';
import { readActions } from '../src/journey/saved.ts';

let shop: ViteDevServer;
let shopUrl: string;
let outputDir: string;

beforeAll(async () => {
  shop = await createServer({ configFile: 'demo-shop/vite.config.ts', server: { port: 0 } });
  await shop.listen();
  shopUrl = shop.resolvedUrls!.local[0]!;
  outputDir = await mkdtemp(join(tmpdir(), 'checkpath-'));
});

afterAll(async () => {
  await shop?.close();
  if (outputDir) await rm(outputDir, { recursive: true, force: true });
});

const run = (url: string, name: string) =>
  runJourney({ url, goal: 'Buy one cup', outputDir: join(outputDir, name) });

/** A local address with nothing listening on it. */
async function deadUrl() {
  const server = createNetServer().listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return `http://127.0.0.1:${port}/`;
}

describe('the keyboard journey', () => {
  it('passes the correct shop and stops before ordering', async () => {
    const result = await run(shopUrl, 'correct');

    expect(result.error).toBeUndefined();
    expect(result.status).toBe('passed');
    expect(result.steps.map((s) => s.key)).toContain('ArrowDown');
    expect(result.steps.some((s) => s.name === 'Place order')).toBe(false);

    const saved = JSON.parse(await readFile(join(outputDir, 'correct', 'result.json'), 'utf8'));
    expect(saved).toEqual(result);
    for (const step of result.steps) {
      await expect(stat(join(outputDir, 'correct', step.screenshot))).resolves.toBeTruthy();
    }
  });

  it('is blocked at the delivery method in the faulty shop', async () => {
    const result = await run(`${shopUrl}?fault=delivery`, 'faulty');

    expect(result.status).toBe('blocked');
    expect(result.blockedAt).toEqual({
      task: 'Delivery method',
      selector: 'fieldset > div:nth-of-type(2)',
      html: '<div class="option">○ Standard delivery</div>',
      reason: 'A mouse can click it, but the keyboard cannot reach it.',
    });
    expect(result.suggestedFix).toEqual({
      before: '<div class="option">○ Standard delivery</div>',
      after:
        '<div class="option"><label><input type="radio" name="choice"> Standard delivery</label></div>',
      retest: 'passed',
    });
    expect(result.error).toBeUndefined();
  });

  // Proves the planted fault is realistic: only keyboard users are affected.
  // This test is the one place a mouse is used.
  it('still lets a mouse user finish the faulty shop', async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.goto(`${shopUrl}?fault=delivery`);
      await page.getByRole('button', { name: 'Add to cart' }).click();
      await page.getByRole('button', { name: 'View cart' }).click();
      await page.getByRole('button', { name: 'Checkout' }).click();
      await page.getByRole('textbox', { name: 'Email' }).fill('test@example.com');
      await page.getByText('Standard delivery').click();
      await page.getByRole('button', { name: 'Continue to payment' }).click();
      await page.getByRole('heading', { name: 'Payment' }).waitFor();
    } finally {
      await browser.close();
    }
  });

  it('names a button that has no name, once a retest shows that naming it helps', async () => {
    const result = await run(`${shopUrl}?fault=unnamed-button`, 'unnamed');

    expect(result.status).toBe('blocked');
    expect(result.blockedAt?.task).toBe('Cart');
    expect(result.blockedAt?.selector).toBe('main > button');
    expect(result.suggestedFix?.after).toContain('aria-label="Checkout"');
    expect(result.suggestedFix?.retest).toBe('passed');
  });

  it('is blocked after the email field when Tab is trapped, and blames nothing', async () => {
    const result = await run(`${shopUrl}?fault=keyboard-trap`, 'trap');

    expect(result.status).toBe('blocked');
    expect(result.blockedAt?.task).toBe('Delivery method');
    expect(result.blockedAt?.selector).toBeUndefined();
  });

  it('refuses an order in a saved journey before pressing any keys', async () => {
    const result = await runJourney({
      url: shopUrl,
      goal: 'Buy one cup',
      outputDir: join(outputDir, 'refused'),
      replay: [{ task: 'Checkout', kind: 'activate', role: 'button', name: '注文を確定する' }],
    });
    expect(result.status).toBe('error');
    expect(result.error).toContain('Refused to press');
    expect(result.steps).toEqual([]);
  });

  it('replays a passed run without a model, on the good shop and the faulty one', async () => {
    await run(shopUrl, 'record');
    const replay = await readActions(join(outputDir, 'record', 'result.json'));

    const again = (url: string, name: string) =>
      runJourney({ url, goal: 'Buy one cup', outputDir: join(outputDir, name), replay });

    const good = await again(shopUrl, 'replay-good');
    expect(good.error).toBeUndefined();
    expect(good.status).toBe('passed');
    expect(good.actions).toEqual(replay);

    const faulty = await again(`${shopUrl}?fault=delivery`, 'replay-faulty');
    expect(faulty.status).toBe('blocked');
    expect(faulty.suggestedFix?.retest).toBe('passed');
  });

  it('raises no alarm for a clickable card around a real radio button', async () => {
    const result = await run(`${shopUrl}?harmless=clickable-card`, 'card');

    expect(result.status).toBe('passed');
  });

  it('reports a tool error when the shop is not running', async () => {
    const result = await run(await deadUrl(), 'down');

    expect(result.status).toBe('error');
    expect(result.blockedAt).toBeUndefined();
  });
});
