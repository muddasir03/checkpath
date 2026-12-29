import { describe, expect, it } from 'vitest';
import { activate, Blocked, chooseRadio, MAX_TABS } from '../src/journey/actions.ts';
import type { Focused, Keyboard } from '../src/journey/types.ts';

const control = (id: number, role: string, name: string): Focused => ({ id, role, name });

/** A pretend page: Tab moves between stops, and ArrowDown moves inside a radio group. */
function fakePage(stops: Focused[][], readable = true) {
  const keys: string[] = [];
  let stop = -1;
  let choice = 0;
  const keyboard: Keyboard = {
    async press(key) {
      keys.push(key);
      if (key === 'Tab') {
        stop = (stop + 1) % stops.length;
        choice = 0;
      }
      if (key === 'ArrowDown') choice = (choice + 1) % stops[stop]!.length;
      return stops[stop]![choice]!;
    },
    async type() {
      return null;
    },
    arrowGroup: async () => null,
    async radioGroup() {
      return readable ? stops[stop]! : null;
    },
  };
  return { keyboard, keys };
}

describe('activate', () => {
  it('tabs to the control and presses Enter', async () => {
    const page = fakePage([[control(1, 'link', 'Home')], [control(2, 'button', 'Checkout')]]);
    await activate(page.keyboard, 'button', 'Checkout');
    expect(page.keys).toEqual(['Tab', 'Tab', 'Enter']);
  });

  it('is blocked once Tab has been round the whole page', async () => {
    const page = fakePage([[control(1, 'link', 'Home')], [control(2, 'link', 'Help')]]);
    await expect(activate(page.keyboard, 'button', 'Checkout')).rejects.toThrow(Blocked);
    expect(page.keys).toEqual(['Tab', 'Tab', 'Tab']);
  });

  it('says what it was looking for and what it reached', async () => {
    const page = fakePage([[control(1, 'link', 'Home')], [control(2, 'link', 'Help')]]);
    const error = await activate(page.keyboard, 'button', 'Checkout').catch((e: unknown) => e);
    expect((error as Blocked).missed).toEqual({
      role: 'button',
      name: 'Checkout',
      visited: new Set([1, 2]),
    });
  });

  it('reports a tool error, not a blocked shop, when it hits its own limit', async () => {
    let id = 0;
    const endless: Keyboard = {
      press: async () => control(id++, 'link', 'More'),
      type: async () => null,
      radioGroup: async () => null,
      arrowGroup: async () => null,
    };
    const error = await activate(endless, 'button', 'Checkout').catch((e: unknown) => e);
    expect(error).not.toBeInstanceOf(Blocked);
    expect(String(error)).toContain(`${MAX_TABS} Tab presses`);
  });
});

describe('chooseRadio', () => {
  const delivery = [control(1, 'radio', 'Express'), control(2, 'radio', 'Standard')];

  it('uses the arrow keys for a choice that is not first', async () => {
    const page = fakePage([delivery]);
    await chooseRadio(page.keyboard, 'Standard');
    expect(page.keys).toEqual(['Tab', 'ArrowDown', 'Space']);
  });

  it('does not press Space on a choice that is already selected', async () => {
    const page = fakePage([[{ ...control(1, 'radio', 'Standard'), state: 'checked' }]]);
    await chooseRadio(page.keyboard, 'Standard');
    expect(page.keys).toEqual(['Tab']);
  });

  it('passes a wrong group without pressing an arrow in it', async () => {
    const gift = [control(3, 'radio', 'Wrapped'), control(4, 'radio', 'Plain')];
    const page = fakePage([gift, delivery]);
    await chooseRadio(page.keyboard, 'Standard');
    expect(page.keys).toEqual(['Tab', 'Tab', 'ArrowDown', 'Space']);
  });

  it('walks a group whose choices it cannot read', async () => {
    const gift = [control(3, 'radio', 'Wrapped'), control(4, 'radio', 'Plain')];
    const page = fakePage([gift, delivery], false);
    await chooseRadio(page.keyboard, 'Standard');
    expect(page.keys).toEqual(['Tab', 'ArrowDown', 'ArrowDown', 'Tab', 'ArrowDown', 'Space']);
  });

  it('is blocked when no group has the choice', async () => {
    const page = fakePage([delivery, [control(5, 'button', 'Continue')]]);
    await expect(chooseRadio(page.keyboard, 'Pickup')).rejects.toThrow(Blocked);
  });
});
