import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createKeyboard } from '../src/browser/keyboard.ts';
import { activate, Blocked, reach } from '../src/journey/actions.ts';

let browser: Browser;
beforeAll(async () => { browser = await chromium.launch(); });
afterAll(() => browser?.close());

async function open(role: string, orientation: string, itemRole: string, key: string) {
  const page = await browser.newPage();
  await page.setContent(`<button>Before</button><div role="${role}" aria-orientation="${orientation}">
    <button role="${itemRole}" tabindex="0">First</button>
    <button role="${itemRole}" tabindex="-1">Target</button>
    </div><button>After</button>
    <script>const items = [...document.querySelectorAll('[role="${role}"] button')];
    document.querySelector('[role="${role}"]').addEventListener('keydown', event => {
      if (event.key !== '${key}') return;
      event.preventDefault();
      const index = items.indexOf(document.activeElement);
      items[index].tabIndex = -1;
      const next = items[(index+1)%items.length];
      next.tabIndex = 0;
      next.focus();
    });</script>`);
  const keys: string[] = [];
  const keyboard = createKeyboard(page, await page.context().newCDPSession(page), async key => { keys.push(key); });
  return { page, keyboard, keys };
}

describe('roving tabindex widgets', () => {
  it.each([
    ['toolbar', 'horizontal', 'button', 'ArrowRight'],
    ['tablist', 'horizontal', 'tab', 'ArrowRight'],
    ['menu', 'vertical', 'menuitem', 'ArrowDown'],
  ])('reaches a target in a %s using its arrow key', async (role, orientation, itemRole, key) => {
    const { page, keyboard, keys } = await open(role!, orientation!, itemRole!, key!);
    try {
      await reach(keyboard, itemRole!, 'Target');
      expect(await page.getByRole(itemRole as 'button' | 'tab' | 'menuitem', { name: 'Target' }).evaluate(el => el === document.activeElement)).toBe(true);
      expect(keys).toContain(key);
    } finally { await page.close(); }
  });
  it('tries the opposite arrow when the first direction makes no progress', async () => {
    const { page, keyboard, keys } = await open('toolbar', 'horizontal', 'button', 'ArrowLeft');
    try {
      await reach(keyboard, 'button', 'Target');
      expect(keys).toContain('ArrowRight');
      expect(keys).toContain('ArrowLeft');
    } finally { await page.close(); }
  });
  it('tabs to a later Checkout button when arrows cannot reach the toolbar one', async () => {
    const page = await browser.newPage();
    try {
      await page.setContent(`
        <div role="toolbar">
          <button tabindex="0">First</button>
          <button tabindex="-1">Checkout</button>
        </div>
        <button id="checkout">Checkout</button>
      `);
      const keys: string[] = [];
      const keyboard = createKeyboard(page, await page.context().newCDPSession(page), async key => { keys.push(key); });
      await activate(keyboard, 'button', 'Checkout');
      expect(keys).toEqual(['Tab', 'ArrowRight', 'ArrowLeft', 'Tab', 'Enter']);
      expect(await page.evaluate(() => document.activeElement?.id)).toBe('checkout');
    } finally { await page.close(); }
  });
  it('does not press arrow keys on an editable control', async () => {
    const page = await browser.newPage();
    try {
      await page.setContent('<div role="toolbar"><input type="number" aria-label="Quantity" value="3" tabindex="0"><button tabindex="-1">Target</button></div>');
      const keys: string[] = [];
      const keyboard = createKeyboard(page, await page.context().newCDPSession(page), async key => { keys.push(key); });
      const error = await reach(keyboard, 'button', 'Target').catch((error: unknown) => error);
      expect(error).toBeInstanceOf(Error);
      expect(error).not.toBeInstanceOf(Blocked);
      expect(keys.length).toBeGreaterThan(1);
      expect(keys.every(key => key === 'Tab')).toBe(true);
      expect(await page.getByRole('spinbutton').inputValue()).toBe('3');
    } finally { await page.close(); }
  });
  it('does not navigate an unrelated group', async () => {
    const { page, keyboard, keys } = await open('toolbar', 'horizontal', 'button', 'ArrowRight');
    try {
      await activate(keyboard, 'button', 'After');
      expect(keys).toEqual(['Tab', 'Tab', 'Tab', 'Enter']);
    } finally { await page.close(); }
  });
  it('does not label an uncertain arrow interaction as blocked', async () => {
    const { page, keyboard, keys } = await open('toolbar', 'horizontal', 'button', 'ArrowUp');
    try {
      const error = await reach(keyboard, 'button', 'Target').catch((error: unknown) => error);
      expect(error).toBeInstanceOf(Error);
      expect(error).not.toBeInstanceOf(Blocked);
      expect(String(error)).toContain('Could not navigate the arrow-key widget');
      expect(keys.slice(keys.indexOf('ArrowLeft') + 1)).toContain('Tab');
    } finally { await page.close(); }
  });
});
