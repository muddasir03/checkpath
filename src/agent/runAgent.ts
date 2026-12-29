import type { CDPSession, Page } from 'playwright';
import { changes, settle } from '../browser/settle.ts';
import { readPage, type Node } from '../browser/snapshot.ts';
import { findCause, findUnnamedButton, type Cause } from '../detect/findCause.ts';
import { Blocked } from '../journey/actions.ts';
import { reachedPayment } from '../journey/payment.ts';
import { isOrderControl, perform } from '../journey/perform.ts';
import type { Action, Keyboard } from '../journey/types.ts';
import type { Decide, Decision } from './decision.ts';
import { nextField } from './fillForm.ts';

export type Limits = {
  maxActions: number;
  maxCostUsd: number;
  /** How long to wait for a change before believing that the model is stuck. */
  patienceMs?: number;
};
export const DEFAULT_LIMITS: Limits = { maxActions: 30, maxCostUsd: 0.1 };
export type Usage = { calls: number; costUsd: number };

const PAGE_LIMIT = 20_000;

export function describe(nodes: Node[]): string {
  return nodes
    .filter((n) => n.name || n.role !== 'StaticText')
    .map((n) =>
      [
        `${n.role} ${JSON.stringify(n.name)}`,
        n.value !== undefined && `contains ${JSON.stringify(n.value)}`,
        n.checked && '(selected)',
        n.disabled && '(disabled)',
      ]
        .filter(Boolean)
        .join(' '),
    )
    .join('\n')
    .slice(0, PAGE_LIMIT);
}

/** The model got no further. Naming this button may show that it was the barrier. */
export class Unproven extends Error {
  readonly cause: Cause;
  readonly task: string;

  constructor(cause: Cause, task: string) {
    super('The model did not get to payment.');
    this.cause = cause;
    this.task = task;
  }
}

function toAction({ action, role, name, value, task }: Decision): Action | null {
  if (action === 'activate' && (role === 'button' || role === 'link')) {
    return { task, kind: 'activate', role, name };
  }
  // Models say "activate", "select", "choose" and "check" loosely. For a radio button or a
  // checkbox the role already says what can be done with it.
  if (action !== 'fill' && action !== 'give_up') {
    if (role === 'radio') return { task, kind: 'choose', name };
    if (role === 'checkbox') return { task, kind: 'check', name };
  }
  if (action === 'fill' && role === 'textbox' && value !== 'none') {
    return { task, kind: 'fill', name, value };
  }
  if (action === 'select' && role === 'combobox' && (value === 'country' || value === 'state')) {
    return { task, kind: 'select', name, value };
  }
  return null;
}

type Session = {
  page: Page;
  cdp: CDPSession;
  keyboard: Keyboard;
  goal: string;
  decide: Decide;
  limits: Limits;
  usage: Usage;
  onTask: (task: string) => void;
  onDone: (action: Action) => void;
  /** Whether an unnamed button may be tried. Only safe for a shop on this computer. */
  tryUnnamed: boolean;
};

/**
 * Lets the model steer until code sees the payment page. Returns normally on success,
 * throws Blocked only for a proven barrier, and any other error if the model got lost.
 */
export async function runAgent(session: Session): Promise<void> {
  const { page, cdp, keyboard, goal, decide, limits, usage, onTask, onDone } = session;
  const history: string[] = [];
  let task = '';
  /** The page as it was when a button or link was last pressed. */
  let pressedOn: string | undefined;
  const filled = new Set<string>();

  /** Ends a run that the model could not finish, noting a button that may be the reason. */
  const stuck = async (nodes: Node[], message: string) => {
    const ids = nodes.flatMap((n) => (n.role === 'button' && !n.name && !n.disabled && n.id ? [n.id] : []));
    const cause = session.tryUnnamed ? await findUnnamedButton(cdp, ids) : null;
    return cause ? new Unproven(cause, task) : new Error(message);
  };

  for (;;) {
    const nodes = await settle(page, cdp);
    // Code, not the model, decides that payment has been reached.
    if (await reachedPayment(page, keyboard, nodes)) return;
    // Told only "done", a model will press a button that does nothing over and over.
    if (pressedOn === page.url() + describe(nodes)) {
      history.push(`${history.pop()}, but the page did not change. Something else is needed first`);
    }
    pressedOn = undefined;

    const field = nextField(page.url(), nodes, filled);
    let decision: Decision;
    if (field) {
      decision = field;
    } else {
      if (usage.calls >= limits.maxActions) {
        throw await stuck(nodes, `Stopped after ${usage.calls} actions without reaching payment.`);
      }
      if (usage.costUsd >= limits.maxCostUsd) {
        throw new Error(`Stopped at the spending limit of $${limits.maxCostUsd}.`);
      }
      const answer = await decide({ goal, page: describe(nodes), history });
      decision = answer.decision;
      usage.calls += 1;
      usage.costUsd += answer.costUsd;
    }
    // Giving up is not a step of the purchase, so the last real step keeps its name.
    if (decision.action !== 'give_up') onTask((task = decision.task));

    const { action, role, name } = decision;
    const request = `${action} ${role} ${JSON.stringify(name)}`;
    const reject = (why: string) => history.push(`${request}: not done, ${why}`);

    if (action === 'give_up') {
      if (await changes(page, cdp, nodes, limits.patienceMs)) {
        reject('the page had not finished loading');
        continue;
      }
      throw await stuck(nodes, 'The model could not find a way to continue.');
    }
    // A screen reader would only say "button", so a blind customer could not choose it.
    if (!name.trim()) {
      reject('it has no name, so a blind customer cannot know what it does');
      continue;
    }
    if (isOrderControl(name)) {
      reject('ordering and paying are forbidden');
      continue;
    }
    const controls = nodes.filter((n) => n.name === name && n.role !== 'StaticText');
    const control = controls.find((n) => n.role === role);
    if (control?.disabled) {
      reject('it is disabled');
      continue;
    }
    if (!control && controls.some((n) => ['button', 'link', 'radio', 'checkbox', 'textbox', 'combobox'].includes(n.role))) {
      reject(`it is a ${controls[0]!.role}, not a ${role}`);
      continue;
    }

    const next = toAction(decision);
    if (!next) {
      reject('it is not a valid action');
      continue;
    }
    // The model takes a while to answer, and the page may have moved on meanwhile.
    const stillThere = async () =>
      (await readPage(cdp)).some((n) => n.name === name && n.role === role);
    if (control && !(await stillThere())) {
      reject('the page changed before it could be done');
      continue;
    }
    const address = page.url();
    try {
      const shown = address + describe(nodes);
      await perform(keyboard, next);
      if (next.kind === 'activate') pressedOn = shown;
      history.push(`${request}: done`);
      onDone(next);
    } catch (error) {
      // A list this tool cannot work need not stop a journey it chose to fill itself.
      if (field && !(error instanceof Blocked)) {
        reject('it could not be filled');
        continue;
      }
      if (!(error instanceof Blocked) || !error.missed) throw error;
      // Never blame the shop using an old reading: the page must still be the one searched.
      await settle(page, cdp);
      if (page.url() !== address || (control && !(await stillThere()))) {
        reject('the page changed while searching');
        continue;
      }
      const cause = await findCause(cdp, name, error.missed.visited);
      // Proof needed: a real control Tab cannot reach, or something only a mouse can use.
      // Without either, the model probably asked for something that is not a control.
      if (cause) error.found = cause;
      if (cause || control) throw error;
      reject('the keyboard found no such control');
    }
  }
}
