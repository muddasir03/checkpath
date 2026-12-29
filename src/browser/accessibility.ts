import type { CDPSession } from 'playwright';
import type { Focused } from '../journey/types.ts';

const STATES = ['checked', 'disabled', 'expanded', 'pressed', 'required', 'invalid'];

async function readElement(cdp: CDPSession, objectId: string): Promise<Focused> {
  const { node } = await cdp.send('DOM.describeNode', { objectId });
  const attributes = node.attributes ?? [];
  const type = attributes[attributes.indexOf('type') + 1] ?? '';
  // Focus stays on one element while Tab moves about inside these.
  const inside =
    node.nodeName === 'IFRAME' || node.nodeName === 'FRAME' ||
    node.shadowRoots?.some((root) => root.shadowRootType === 'closed')
      ? 'unseen'
      : node.nodeName === 'INPUT' && /^(date|time|datetime-local|month|week)$/.test(type)
        ? 'parts'
        : undefined;
  const { nodes } = await cdp.send('Accessibility.getPartialAXTree', {
    objectId,
    fetchRelatives: false,
  });

  // Chromium still names a hidden element once it has focus. A screen reader may not.
  const hidden = await cdp.send('Runtime.callFunctionOn', {
    objectId,
    functionDeclaration: `function () {
      for (let element = this; element; element = element.getRootNode().host) {
        if (element.closest('[aria-hidden="true"]')) return true;
      }
      return false;
    }`,
    returnByValue: true,
  });
  const entry = hidden.result.value ? undefined : nodes[0];
  const state = (entry?.properties ?? [])
    .filter((p) => STATES.includes(p.name) && String(p.value.value) !== 'false')
    .map((p) => (String(p.value.value) === 'true' ? p.name : `${p.name}: ${p.value.value}`))
    .join(', ');

  return {
    id: node.backendNodeId,
    role: String(entry?.role?.value ?? ''),
    name: String(entry?.name?.value ?? ''),
    ...(state && { state }),
    ...(inside && { inside }),
    ...(entry?.role?.value === 'combobox' && { value: String(entry.value?.value ?? '') }),
  };
}

/** Runs in the page. The focused element, looking inside web components. */
const FOCUSED = `(() => {
  let element = document.activeElement;
  while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
  return element;
})()`;

/** Reads the focused element's entry in Chromium's accessibility tree. */
export async function readFocused(cdp: CDPSession): Promise<Focused | null> {
  const { result } = await cdp.send('Runtime.evaluate', {
    expression: `${FOCUSED} === document.body ? null : ${FOCUSED}`,
  });
  return result.objectId ? readElement(cdp, result.objectId) : null;
}

/** Runs in the page. The radio buttons that share a group with the focused one. */
const GROUP = `(() => {
  const focused = ${FOCUSED};
  if (focused instanceof HTMLInputElement && focused.type === 'radio') {
    if (!focused.name) return [focused];
    return [...focused.getRootNode().querySelectorAll('input[type="radio"]')].filter(
      (radio) => radio.name === focused.name && radio.form === focused.form,
    );
  }
  const group = focused?.closest('[role="radiogroup"]');
  return group ? [...group.querySelectorAll('[role="radio"]')] : null;
})()`;

/**
 * Reads the choices in the focused radio's group without pressing anything, so a group
 * can be ruled out before an arrow key changes its selection. Null if it cannot tell.
 */
export async function readRadioGroup(cdp: CDPSession): Promise<Focused[] | null> {
  const { result } = await cdp.send('Runtime.evaluate', { expression: GROUP });
  if (!result.objectId) return null;
  const { result: properties } = await cdp.send('Runtime.getProperties', {
    objectId: result.objectId,
    ownProperties: true,
  });
  const choices: Focused[] = [];
  for (const property of properties) {
    if (/^\d+$/.test(property.name) && property.value?.objectId) {
      choices.push(await readElement(cdp, property.value.objectId));
    }
  }
  return choices;
}

/** Only inspect roving-tabindex widgets whose focus is on one of their own items. */
const ARROW_GROUP = `(() => {
  const focused = ${FOCUSED};
  const selector = '[role="toolbar"], [role="menu"], [role="menubar"], [role="tablist"]';
  const group = focused?.closest(selector);
  if (!group || group === focused || !focused.hasAttribute('tabindex')) return null;
  const items = [...group.querySelectorAll('[tabindex]')].filter(
    item => item.closest(selector) === group &&
      (item.tabIndex === 0 || item.tabIndex === -1),
  );
  if (!items.includes(focused) || !items.some(item => item.tabIndex === -1)) return null;
  const orientation = group.getAttribute('aria-orientation');
  const vertical = orientation === 'vertical' ||
    (orientation !== 'horizontal' && group.getAttribute('role') === 'menu');
  return [vertical, ...items];
})()`;

/** The same accessibility-tree role/name lookup used to check the actual focused item. */
export async function readArrowGroup(cdp: CDPSession): Promise<{
  choices: Focused[];
  direction: 'horizontal' | 'vertical';
} | null> {
  const { result } = await cdp.send('Runtime.evaluate', { expression: ARROW_GROUP });
  if (!result.objectId) return null;
  const { result: properties } = await cdp.send('Runtime.getProperties', {
    objectId: result.objectId,
    ownProperties: true,
  });
  const choices: Focused[] = [];
  let direction: 'horizontal' | 'vertical' = 'horizontal';
  for (const property of properties) {
    if (property.name === '0') {
      direction = property.value?.value ? 'vertical' : 'horizontal';
    } else if (/^\d+$/.test(property.name) && property.value?.objectId) {
      choices.push(await readElement(cdp, property.value.objectId));
    }
  }
  return { choices, direction };
}
