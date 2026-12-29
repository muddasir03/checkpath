import type { Page } from 'playwright';
import type { Node } from '../browser/snapshot.ts';
import { reach } from './actions.ts';
import { isOrderControl } from './perform.ts';
import type { Keyboard } from './types.ts';

/**
 * A separate payment page. Deliberately strict: missing one gives an error, but a wrong
 * match would pass a broken shop.
 */
export function isPaymentPage(url: string, nodes: Node[]): boolean {
  return (
    new URL(url).pathname.split('/').includes('payment') ||
    nodes.some(
      (n) =>
        n.role === 'heading' && n.level === 1 && /^payment( method| details)?$/i.test(n.name),
    )
  );
}

/** Runs in the page. True when nothing the form insists on is still missing. */
const COMPLETE = `(() => {
  const shown = (element) => element.checkVisibility({ visibilityProperty: true });
  const fields = [...document.querySelectorAll(':is(input, select, textarea)[required]')];
  const groups = [...document.querySelectorAll('[role="radiogroup"]')];
  const agreements = [...document.querySelectorAll('input[type="checkbox"], [role="checkbox"]')]
    .filter((box) => /agree|terms|consent/i.test(box.labels?.[0]?.innerText ?? box.ariaLabel ?? ''));
  const ticked = (box) => box.checked === true || box.getAttribute('aria-checked') === 'true';
  return (
    fields.filter(shown).every((field) => field.checkValidity()) &&
    groups.filter(shown).every((group) =>
      group.querySelector('input:checked, [aria-checked="true"]')) &&
    agreements.every(ticked)
  );
})()`;

/**
 * A one-page checkout has no payment page. It is reached when the form is complete, a
 * payment section and an order button are there, and Tab gets to that button. The button
 * is never pressed. Throws Blocked if Tab cannot get to it.
 */
async function reachesOrderButton(page: Page, keyboard: Keyboard, nodes: Node[]) {
  const button = nodes.find((n) => n.role === 'button' && isOrderControl(n.name) && !n.disabled);
  if (!button) return false;
  const headings = nodes.filter((n) => n.role === 'heading').map((n) => n.name);
  if (!headings.some((h) => /^payment( method| details)?$/i.test(h))) return false;
  // A delivery section with nothing chosen means a step was skipped or cannot be done.
  const delivery = headings.some((h) => /(delivery|shipping) (method|option)/i.test(h));
  if (delivery && !nodes.some((n) => n.role === 'radio' && n.checked)) return false;
  if (!(await page.evaluate<boolean>(COMPLETE))) return false;

  await reach(keyboard, 'button', button.name);
  return true;
}

export async function reachedPayment(page: Page, keyboard: Keyboard, nodes: Node[]) {
  return isPaymentPage(page.url(), nodes) || reachesOrderButton(page, keyboard, nodes);
}
