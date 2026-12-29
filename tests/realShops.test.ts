import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Decision } from '../src/agent/decision.ts';
import { runAgent } from '../src/agent/runAgent.ts';
import { createKeyboard } from '../src/browser/keyboard.ts';
import { readPage } from '../src/browser/snapshot.ts';
import { Blocked, reach, selectOption } from '../src/journey/actions.ts';
import { reachedPayment } from '../src/journey/payment.ts';

/** Behaviour that the demo shop is too simple to show, and a real shop revealed. */
let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch();
});

afterAll(() => browser?.close());

async function open(html: string) {
  const page = await browser.newPage();
  await page.setContent(html);
  const cdp = await page.context().newCDPSession(page);
  return { page, cdp, keyboard: createKeyboard(page, cdp) };
}

const act = (action: Decision['action'], role: Decision['role'], name: string): Decision => ({
  action,
  role,
  name,
  value: 'none',
  task: name,
});

/** Runs the agent on one request, after `meanwhile` has changed the page. */
async function agentOn(html: string, meanwhile: (page: Page) => Promise<unknown>) {
  const { page, cdp, keyboard } = await open(html);
  const histories: string[][] = [];
  const run = runAgent({
    page,
    cdp,
    keyboard,
    goal: 'Buy one product',
    limits: { maxActions: 5, maxCostUsd: 1, patienceMs: 1000 },
    usage: { calls: 0, costUsd: 0 },
    tryUnnamed: false,
    onTask: () => {},
    onDone: () => {},
    decide: async ({ history }) => {
      histories.push([...history]);
      if (histories.length > 1) return { decision: act('give_up', 'none', ''), costUsd: 0 };
      await meanwhile(page);
      return { decision: act('activate', 'button', 'Add to cart'), costUsd: 0 };
    },
  });
  return { error: await run.catch((e: unknown) => e), histories };
}

it.each(['select', 'activate'] as const)('takes "%s" on a radio button to mean choosing it', async (word) => {
  const { page, cdp, keyboard } = await open(
    '<main><label><input type="radio" name="d">Express</label></main>',
  );
  const run = runAgent({
    page,
    cdp,
    keyboard,
    goal: 'Buy one product',
    limits: { maxActions: 1, maxCostUsd: 1 },
    usage: { calls: 0, costUsd: 0 },
    tryUnnamed: false,
    onTask: () => {},
    onDone: () => {},
    decide: async () => ({ decision: act(word, 'radio', 'Express'), costUsd: 0 }),
  });

  await expect(run).rejects.toThrow('Stopped after 1');
  expect(await page.isChecked('input')).toBe(true);
});

describe('a page that changes under the tool', () => {
  const shop = '<main><button>Add to cart</button></main>';
  const signIn = '<main><a href="#">Help</a><button>Sign in</button></main>';
  const swap = `document.querySelector('main').outerHTML = '${signIn}'`;

  it('is not blamed when it changes while the model is thinking', async () => {
    const { error, histories } = await agentOn(shop, (page) => page.evaluate(swap));

    expect(error).not.toBeInstanceOf(Blocked);
    expect(histories[1]?.[0]).toContain('the page changed');
  });

  it('is looked at again when it was still loading as the model gave up', async () => {
    const { page, cdp, keyboard } = await open('<main><p>Loading</p></main>');
    const histories: string[][] = [];
    const run = runAgent({
      page,
      cdp,
      keyboard,
      goal: 'Buy one product',
      limits: { maxActions: 3, maxCostUsd: 1, patienceMs: 3000 },
      usage: { calls: 0, costUsd: 0 },
      tryUnnamed: false,
      onTask: () => {},
      onDone: () => {},
      decide: async ({ history }) => {
        histories.push([...history]);
        if (histories.length === 1) {
          await page.evaluate(`setTimeout(() => (document.body.innerHTML = '<button>Pay</button>'), 500)`);
        }
        return { decision: act('give_up', 'none', ''), costUsd: 0 };
      },
    });

    await expect(run).rejects.toThrow('could not find a way');
    expect(histories).toHaveLength(2);
    expect(histories[1]?.[0]).toContain('had not finished loading');
  });

  it('is not blamed when it changes while Tab is searching', async () => {
    const { error, histories } = await agentOn(shop, (page) =>
      page.evaluate(`addEventListener('keydown', () => { ${swap} }, { once: true })`),
    );

    expect(error).not.toBeInstanceOf(Blocked);
    expect(histories[1]?.[0]).toContain('the page changed');
  });
});

describe('a drop-down', () => {
  const list = `<label>Country <select>
    <option value="" disabled selected>Select</option>
    <option>United Kingdom</option><option>United States</option></select></label>`;

  it('is chosen from with the keyboard', async () => {
    const { page, keyboard } = await open(list);
    await selectOption(keyboard, 'Country', 'United States');
    expect(await page.locator('select').inputValue()).toBe('United States');
  });

  it('gives a tool error, not a blocked shop, when the option is not there', async () => {
    const { keyboard } = await open(list);
    const error = await selectOption(keyboard, 'Country', 'Germany').catch((e: unknown) => e);
    expect(error).not.toBeInstanceOf(Blocked);
    expect(String(error)).toContain('Could not choose');
  });
});

describe('a one-page checkout', () => {
  const checkout = ({ email = 'a@b.co', checked = 'checked', agreed = 'checked', order = '' }) =>
    `<h1>Checkout</h1>
     <input aria-label="Email" type="email" required value="${email}">
     <h2>Delivery method</h2>
     <div role="radiogroup"><input type="radio" name="d" aria-label="Standard" ${checked}></div>
     <label><input type="checkbox" ${agreed}> I agree to the Terms</label>
     <h2>Payment method</h2>
     ${order || '<button onclick="window.ordered = true">Place Order</button>'}`;

  async function reached(html: string) {
    const { page, cdp, keyboard } = await open(html);
    const result = await reachedPayment(page, keyboard, await readPage(cdp));
    expect(await page.evaluate('window.ordered')).toBeUndefined();
    return result;
  }

  it('is reached when everything is filled in, without pressing the order button', async () => {
    expect(await reached(checkout({}))).toBe(true);
  });

  it('recognises an order label in another language without pressing it', async () => {
    const order = '<button onclick="window.ordered = true">Jetzt kaufen</button>';
    expect(await reached(checkout({ order }))).toBe(true);
  });

  it('does not count an ordinary Checkout button as an order', async () => {
    expect(await reached(checkout({ order: '<button>Checkout</button>' }))).toBe(false);
  });

  it.each([
    ['a required field is empty', { email: '' }],
    ['no delivery method is chosen', { checked: '' }],
    ['the terms are not agreed', { agreed: '' }],
  ])('is not reached when %s', async (_, missing) => {
    expect(await reached(checkout(missing))).toBe(false);
  });

  it('is blocked when Tab cannot get to the order button', async () => {
    const order = '<div role="button" onclick="window.ordered = true">Place Order</div>';
    await expect(reached(checkout({ order }))).rejects.toThrow(Blocked);
  });
});

describe('a page where the control cannot be had at all', () => {
  it.each([
    ['nothing can take focus', '<main><div>Add to cart</div></main>'],
    ['the button is hidden from screen readers', '<main><button aria-hidden="true">Add to cart</button></main>'],
  ])('is blocked when %s', async (_, html) => {
    const { keyboard } = await open(html);

    await expect(reach(keyboard, 'button', 'Add to cart')).rejects.toBeInstanceOf(Blocked);
  });
});

describe('controls that are not at the top of the page', () => {
  const buttons = '<button>One</button><button>Two</button>';
  const component = (mode: string) =>
    `<main><x-a></x-a></main><script>customElements.define('x-a', class extends HTMLElement {
      constructor() { super(); this.attachShadow({ mode: '${mode}' }).innerHTML = '${buttons}'; }
    });</script>`;

  it.each([
    ['an open web component', component('open')],
    ['past a date field', `<main><input type="date" aria-label="Day"><button>Two</button></main>`],
  ])('are reached: %s', async (_, html) => {
    const { keyboard } = await open(html);

    await expect(reach(keyboard, 'button', 'Two')).resolves.toBeUndefined();
  });

  it.each([
    ['an embedded frame', `<main><button>A</button><iframe srcdoc="${buttons.replaceAll('"', '&quot;')}"></iframe></main>`],
    ['a closed web component', component('closed')],
  ])('are not blamed on the shop: %s', async (_, html) => {
    const { keyboard } = await open(html);
    const search = reach(keyboard, 'button', 'Two');

    await expect(search).rejects.toThrow('cannot read');
    await expect(search).rejects.not.toBeInstanceOf(Blocked);
  });
});
