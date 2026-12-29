export type Listener = (event: object) => void;
export type AddEventListener = (type: string, listener: Listener) => void;
export type Attempt = ReturnType<typeof createAttempt>;
export type Dialog = ReturnType<typeof createDialog>;

export const createAttempt = (attempt: number, addEventListener: AddEventListener) => {
  let focused = '';
  const tabs = ['feedback', 'trace'].map((name, index) => {
    const attributes: Record<string, string> = {
      'aria-selected': String(index === 0),
      'aria-controls': `panel-${String(attempt)}-${name}`,
    };
    return {
      dataset: { tab: name },
      id: `tab-${String(attempt)}-${name}`,
      tabIndex: index === 0 ? 0 : -1,
      attributes,
      setAttribute(key: string, value: string) {
        this.attributes[key] = value;
        if (key === 'tabindex') {
          this.tabIndex = Number(value);
        }
      },
      getAttribute(key: string) {
        return this.attributes[key];
      },
      focus() {
        focused = name;
      },
      closest(selector: string): object | null {
        const parent = selector === '.trial-detail' ? scope : null;
        return selector.includes('[data-tab]') ? this : parent;
      },
    };
  });
  const panels = ['feedback', 'trace'].map((name, index) => ({
    dataset: { panel: name },
    id: `panel-${String(attempt)}-${name}`,
    hidden: index !== 0,
  }));
  const scope = {
    dataset: { attempt: `attempt-${String(attempt)}` },
    hidden: false,
    addEventListener,
    contains: () => true,
    querySelectorAll: (selector: string) => {
      if (selector.includes('data-tab')) {
        return tabs;
      }
      return selector.includes('data-panel') ? panels : [];
    },
    querySelector: (selector: string) =>
      panels.find((panel) => selector.includes(panel.id)) ?? null,
  };
  const support = {
    dataset: { showTrace: '' },
    closest(selector: string): object | null {
      const parent = selector === '.trial-detail' ? scope : null;
      return selector.includes('[data-show-trace]') ? this : parent;
    },
  };
  return { tabs, panels, scope, support, focused: () => focused };
};

export const createDialog = (attempts: Attempt[], addEventListener: AddEventListener) => ({
  addEventListener,
  open: false,
  scrollTop: 400,
  showModal() {
    this.open = true;
    this.scrollTop = 600;
  },
  close() {
    this.open = false;
  },
  querySelectorAll: (selector: string) =>
    selector === '.trial-detail'
      ? attempts.map((attempt) => attempt.scope)
      : attempts.flatMap<object>((attempt) => attempt.scope.querySelectorAll(selector)),
});
