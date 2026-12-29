import type { CDPSession, Page } from 'playwright';
import type { Focused, Keyboard } from '../journey/types.ts';
import { readArrowGroup, readFocused, readRadioGroup } from './accessibility.ts';

/** Is told about every key press, with what has focus afterwards. */
export type OnKey = (key: string, focused: Focused | null) => Promise<void>;

export function createKeyboard(page: Page, cdp: CDPSession, onKey?: OnKey): Keyboard {
  const after = async (key: string) => {
    const focused = await readFocused(cdp);
    await onKey?.(key, focused);
    return focused;
  };
  return {
    press: async (key) => {
      await page.keyboard.press(key);
      return after(key);
    },
    type: async (text) => {
      await page.keyboard.type(text);
      return after(`type "${text}"`);
    },
    radioGroup: () => readRadioGroup(cdp),
    arrowGroup: () => readArrowGroup(cdp),
  };
}
