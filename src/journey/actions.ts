import type { Cause } from '../detect/findCause.ts';
import type { Focused, Keyboard } from './types.ts';

/** The control a search could not reach, and everything it did reach instead. */
export type Missed = { role: string; name: string; visited: Set<number> };

/** The shop stopped the customer. */
export class Blocked extends Error {
  readonly missed: Missed | undefined;
  /** Set when the guilty element has already been identified. */
  found?: Cause;

  constructor(message: string, missed?: Missed) {
    super(message);
    this.missed = missed;
  }
}

/** A safety limit, so a page that creates new controls forever cannot loop the tool. */
export const MAX_TABS = 300;
const EMPTY_TABS = 5;

type Target = { role: string; name: string };

function matches(focused: Focused, target: Target): boolean {
  return focused.role === target.role && focused.name === target.name;
}

/**
 * Presses Tab until the target has focus. Gives up as blocked when Tab returns to a
 * control it has already visited, because the whole page has then been searched.
 * `visit` may search further from a control and return the target if it found it.
 */
async function tabUntil(
  keyboard: Keyboard,
  target: Target,
  visit?: (focused: Focused, seen: Set<number>) => Promise<Focused | null>,
): Promise<Focused> {
  const seen = new Set<number>();
  /** Set once Tab has gone somewhere this tool cannot read, so it cannot rule the control out. */
  let unseen = false;
  // A later Tab stop may have the same role and name as an unreachable widget item.
  let arrowError: Error | undefined;
  const missed = () => {
    if (arrowError) return arrowError;
    if (unseen) {
      return new Error(
        `Could not find a ${target.role} named "${target.name}". It may be inside an embedded frame, which this tool cannot read.`,
      );
    }
    return new Blocked(`Tab never reached a ${target.role} named "${target.name}".`, {
      role: target.role,
      name: target.name,
      visited: seen,
    });
  };
  let nothing = 0;
  for (let tabs = 0; tabs < MAX_TABS; tabs++) {
    const focused = await keyboard.press('Tab');
    if (!focused) {
      // Several presses in a row with nothing focused: there is nothing here to Tab to.
      if (++nothing === EMPTY_TABS) throw missed();
      continue;
    }
    nothing = 0;
    if (matches(focused, target)) return focused;
    if (focused.inside) {
      // Meeting it again does not mean that Tab has been all the way round.
      unseen ||= focused.inside === 'unseen';
      seen.add(focused.id);
      continue;
    }
    if (seen.has(focused.id)) throw missed();
    seen.add(focused.id);
    const found = (await visit?.(focused, seen)) ?? (await arrowUntil(keyboard, focused, target));
    if (found instanceof Error) {
      arrowError ??= found;
      continue;
    }
    if (found) return found;
  }
  if (unseen || arrowError) throw missed();
  // Not a verdict about the shop: the tool stopped before it had searched everything.
  throw new Error(`Gave up after ${MAX_TABS} Tab presses looking for "${target.name}".`);
}

/**
 * Search only a widget known to contain the requested role and name. Arrow keys
 * can change selection, so never explore an unrelated widget. Try both directions
 * to support a group that stops at its ends instead of wrapping. Return expected
 * navigation errors so Tab can continue. Browser failures still throw.
 */
async function arrowUntil(keyboard: Keyboard, entry: Focused, target: Target): Promise<Focused | Error | null> {
  const group = await keyboard.arrowGroup();
  if (!group || !group.choices.some((choice) => matches(choice, target))) return null;
  const ids = new Set(group.choices.map((choice) => choice.id));
  const keys = group.direction === 'vertical' ? ['ArrowDown', 'ArrowUp'] : ['ArrowRight', 'ArrowLeft'];
  let current = entry;
  for (const key of keys) {
    const walked = new Set([current.id]);
    for (let count = 0; count < Math.min(ids.size, MAX_TABS); count++) {
      // Do not adjust a value or caret while trying to move to another item.
      if (['textbox', 'searchbox', 'combobox', 'spinbutton', 'slider'].includes(current.role)) {
        return new Error(`Cannot safely navigate the arrow-key widget to "${target.name}".`);
      }
      const next = await keyboard.press(key);
      if (!next || !ids.has(next.id)) {
        return new Error(`Arrow navigation left the widget while looking for "${target.name}".`);
      }
      if (matches(next, target)) return next;
      current = next;
      if (walked.has(next.id)) break;
      walked.add(next.id);
    }
  }
  // We know this widget contains the requested control but cannot be certain
  // how its keyboard interaction works. This is not evidence of a blocked shop.
  return new Error(`Could not navigate the arrow-key widget to "${target.name}".`);
}

/** Moves focus to a control without using it. */
export async function reach(keyboard: Keyboard, role: string, name: string) {
  await tabUntil(keyboard, { role, name });
}

/** A native drop-down takes the typed name of an option, without being opened. */
export async function selectOption(keyboard: Keyboard, name: string, option: string) {
  await tabUntil(keyboard, { role: 'combobox', name });
  const after = await keyboard.type(option);
  // Not the shop's fault: it may be a list this tool does not know how to work.
  if (after?.value !== option) throw new Error(`Could not choose "${option}" in "${name}".`);
}

export async function activate(keyboard: Keyboard, role: 'button' | 'link', name: string) {
  await tabUntil(keyboard, { role, name });
  await keyboard.press('Enter');
}

export async function fillIn(keyboard: Keyboard, name: string, text: string) {
  await tabUntil(keyboard, { role: 'textbox', name });
  // Replace whatever is there, so filling a field twice does not double the text.
  await keyboard.press('ControlOrMeta+a');
  await keyboard.type(text);
}

export async function tickCheckbox(keyboard: Keyboard, name: string) {
  const found = await tabUntil(keyboard, { role: 'checkbox', name });
  if (!found.state?.split(', ').includes('checked')) await keyboard.press('Space');
}

/**
 * Tab enters a radio group only once. The other choices are reached with the arrow
 * keys, which also select as they move. So we first read what a group contains, and
 * walk it only if it can hold the choice, leaving other groups as they were.
 */
export async function chooseRadio(keyboard: Keyboard, name: string) {
  const target = { role: 'radio', name };
  const found = await tabUntil(keyboard, target, async (entry, seen) => {
    if (entry.role !== 'radio') return null;
    const choices = await keyboard.radioGroup();
    if (choices && !choices.some((choice) => matches(choice, target))) {
      for (const choice of choices) seen.add(choice.id);
      return null;
    }
    const group = new Set([entry.id]);
    for (;;) {
      const next = await keyboard.press('ArrowDown');
      if (next && matches(next, target)) return next;
      // Stop when the choices come round again, or if the arrow left the radios.
      if (next?.role !== 'radio' || group.has(next.id)) return null;
      group.add(next.id);
      seen.add(next.id);
    }
  });
  if (!found.state?.split(', ').includes('checked')) await keyboard.press('Space');
}
