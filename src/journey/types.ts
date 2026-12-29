/** What the browser says about the control that has keyboard focus. */
export type Focused = {
  /** Identifies the element, so the search can tell when it has come round again. */
  id: number;
  role: string;
  name: string;
  state?: string;
  /** The chosen option of a drop-down. */
  value?: string;
  /** Set when Tab can move within this element. `unseen` means its controls cannot be read. */
  inside?: 'unseen' | 'parts';
};

import type { TestValue } from './testData.ts';

/** One thing a customer does. Saved actions can be replayed without a model. */
export type Action = { task: string; name: string } & (
  | { kind: 'activate'; role: 'button' | 'link' }
  | { kind: 'choose' }
  | { kind: 'check' }
  | { kind: 'fill' | 'select'; value: TestValue }
);

/** The only things a journey can do to a page. There is deliberately no mouse here. */
export interface Keyboard {
  /** Returns the focused control after the key press, or null if nothing has focus. */
  press(key: string): Promise<Focused | null>;
  type(text: string): Promise<Focused | null>;
  /** Reads, without pressing anything, the choices in the focused radio's group. */
  radioGroup(): Promise<Focused[] | null>;
  /** Reads a roving-tabindex widget and its orientation without moving focus. */
  arrowGroup(): Promise<{ choices: Focused[]; direction: 'horizontal' | 'vertical' } | null>;
}

/** One key press. Role, name and state describe what has focus after the press. */
export type Step = {
  task: string;
  key: string;
  role: string;
  name: string;
  state?: string;
  screenshot: string;
};

export type Result = {
  goal: string;
  status: 'passed' | 'blocked' | 'error';
  steps: Step[];
  /** The actions that were completed, in order. */
  actions: Action[];
  /** `selector` and `html` are present only when the guilty element was identified. */
  blockedAt?: { task: string; reason: string; selector?: string; html?: string };
  /** `retest` says whether the journey got past this step with the fix applied. */
  suggestedFix?: { before: string; after: string; retest: 'passed' | 'failed'; detail?: string };
  error?: string;
  /** Present when a model steered the journey. */
  ai?: { calls: number; costUsd: number };
};
