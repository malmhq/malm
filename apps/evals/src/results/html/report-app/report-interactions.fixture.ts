import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import type { RuntimeValue } from '@malm/contracts';
import {
  createAttempt,
  createDialog,
  type AddEventListener,
  type Attempt,
  type Dialog,
  type Listener,
} from './report-interactions-elements.fixture.ts';

const script = readFileSync(new URL('../report.ts', import.meta.url), 'utf8');

type FixtureState = {
  printed: RuntimeValue[];
  selectedCommand: string;
  closeFocus: { preventScroll?: boolean } | null;
  selectionCopies: string[];
};

type PageParts = {
  attempts: Attempt[];
  dialog: Dialog;
  detailText: { scrollTop: number; replaceChildren: () => void };
  closeControl: object;
  cell: object;
  printDetails: object;
};

const createPageDocument = (parts: PageParts, state: FixtureState, selectionCopy: boolean) => {
  const { attempts, dialog, detailText, closeControl, cell, printDetails } = parts;
  const control = { addEventListener() {}, value: 'all', hidden: false };
  return {
    ...dialog,
    createElement: () => ({
      value: '',
      readOnly: false,
      style: { position: '', opacity: '' },
      select() {
        state.selectedCommand = this.value;
      },
      remove() {},
    }),
    execCommand: () => {
      if (selectionCopy) {
        state.selectionCopies.push(state.selectedCommand);
      }
      return selectionCopy;
    },
    querySelectorAll: (selector: string) => {
      if (selector.startsWith('.scenario-result')) {
        return [cell];
      }
      return selector === 'template[data-title]'
        ? attempts.map((attempt) => ({
            content: { cloneNode: () => attempt.scope.dataset.attempt },
          }))
        : dialog.querySelectorAll(selector);
    },
    querySelector: (selector: string) => {
      if (selector === '#result-detail') {
        return dialog;
      }
      if (selector === '#detail-text') {
        return detailText;
      }
      if (selector === '#close-detail') {
        return closeControl;
      }
      if (selector === '#print-details') {
        return printDetails;
      }
      return control;
    },
    getElementById: (id: string) =>
      id === 'fixture-detail'
        ? { dataset: { title: 'Synthetic scenario' }, content: { cloneNode: () => ({}) } }
        : attempts.flatMap((attempt) => attempt.panels).find((panel) => panel.id === id),
    documentElement: { classList: { toggle: () => true } },
  };
};

const clickListeners = (listeners: Map<string, Listener[]>, target: object) => {
  for (const listener of listeners.get('click') ?? []) {
    listener({ target });
  }
};

const copyRerun = async (listeners: Map<string, Listener[]>, command: string) => {
  const status = { textContent: '' };
  const code = { hidden: true };
  const control = {
    dataset: { copyRerun: command },
    parentElement: {
      querySelector: (selector: string) => (selector === 'code' ? code : status),
      append() {},
    },
  };
  clickListeners(listeners, {
    closest: (selector: string) => (selector === '[data-copy-rerun]' ? control : null),
  });
  await Promise.resolve();
  return { message: status.textContent, commandVisible: !code.hidden };
};

const selectAttempt = (listeners: Map<string, Listener[]>, index: number) => {
  const control = {
    dataset: { selectAttempt: `attempt-${String(index)}` },
    closest: () => ({ hidePopover() {} }),
  };
  clickListeners(listeners, {
    closest: (selector: string) => (selector.includes('data-select-attempt') ? control : null),
  });
};

const createControls = (
  openListeners: (() => void)[],
  closeListeners: (() => void)[],
  state: FixtureState,
) => ({
  closeControl: {
    addEventListener(_type: string, listener: () => void) {
      closeListeners.push(listener);
    },
    focus(options?: { preventScroll?: boolean }) {
      state.closeFocus = { ...options };
    },
  },
  cell: {
    dataset: { detail: 'fixture-detail' },
    querySelector: () => ({ innerHTML: 'Passed' }),
    hasAttribute: () => false,
    addEventListener(_type: string, listener: () => void) {
      openListeners.push(listener);
    },
  },
  printDetails: {
    replaceChildren(...nodes: RuntimeValue[]) {
      state.printed = nodes;
    },
  },
});

const createTabDriver = (
  listeners: Map<string, Listener[]>,
  attempts: Attempt[],
  dialog: Dialog,
) => {
  const entryAt = (attempt: number) => {
    const entry = attempts[attempt];
    assert.ok(entry);
    return entry;
  };
  return {
    dispatch(
      type: string,
      index: number | 'support',
      options: { key?: string; attempt?: number } = {},
    ) {
      const entry = entryAt(options.attempt ?? 0);
      const target = index === 'support' ? entry.support : entry.tabs[index];
      for (const listener of listeners.get(type) ?? []) {
        listener({ target, currentTarget: dialog, key: options.key, preventDefault() {} });
      }
    },
    state: (attempt = 0) => {
      const entry = entryAt(attempt);
      return {
        selected: entry.tabs.map((tab) => tab.attributes['aria-selected']),
        tabIndex: entry.tabs.map((tab) => tab.tabIndex),
        hidden: entry.panels.map((panel) => panel.hidden),
      };
    },
    focused: (attempt = 0) => entryAt(attempt).focused(),
    visibleAttempts: () =>
      attempts
        .filter((attempt) => !attempt.scope.hidden)
        .map((attempt) => attempt.scope.dataset.attempt),
  };
};

export const setup = (
  attemptCount = 1,
  clipboard?: { writeText: (value: string) => Promise<void> },
  selectionCopy = false,
) => {
  const listeners = new Map<string, Listener[]>();
  const addEventListener: AddEventListener = (type, listener) => {
    listeners.set(type, [...(listeners.get(type) ?? []), listener]);
  };
  const attempts = Array.from({ length: attemptCount }, (_, attempt) =>
    createAttempt(attempt, addEventListener),
  );
  const dialog = createDialog(attempts, addEventListener);
  const detailText = { scrollTop: 500, replaceChildren() {} };
  const openListeners: (() => void)[] = [];
  const closeListeners: (() => void)[] = [];
  const state: FixtureState = {
    printed: [],
    selectedCommand: '',
    closeFocus: null,
    selectionCopies: [],
  };
  const document = createPageDocument(
    {
      attempts,
      dialog,
      detailText,
      ...createControls(openListeners, closeListeners, state),
    },
    state,
    selectionCopy,
  );
  runInNewContext(script, { navigator: { clipboard }, document, window: { addEventListener } });
  return {
    selectionCopies: state.selectionCopies,
    open: () => {
      for (const listener of openListeners) {
        listener();
      }
    },
    close: () => {
      for (const listener of closeListeners) {
        listener();
      }
    },
    scroll() {
      dialog.scrollTop = 900;
      detailText.scrollTop = 800;
      state.closeFocus = null;
    },
    dialogState: () => ({
      open: dialog.open,
      scrollTop: dialog.scrollTop,
      contentScrollTop: detailText.scrollTop,
      closeFocus: state.closeFocus,
    }),
    copyRerun: (command: string) => copyRerun(listeners, command),
    ...createTabDriver(listeners, attempts, dialog),
    selectAttempt: (index: number) => {
      selectAttempt(listeners, index);
    },
    print: () => {
      for (const listener of listeners.get('beforeprint') ?? []) {
        listener({});
      }
      return state.printed;
    },
  };
};
