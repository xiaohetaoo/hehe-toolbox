/* 首次使用引导：三步，可跳过，可重看（TypeScript 源）。 */
(function () {
  interface UiShape {
    h: (tag: string, attrs: Record<string, unknown> | null, ...children: unknown[]) => HTMLElement;
    div: (cls: string, ...children: unknown[]) => HTMLElement;
    btn: (text: string, cls?: string, onClick?: () => void) => HTMLButtonElement;
    icon: (name: string) => Node;
    modal: (opts: { title: string; body: unknown; width?: number; onClose?: () => void }) => { close: () => void };
  }
  interface OnboardingStateShape {
    markDone: (rec: unknown, opts: unknown) => unknown;
    shouldShow: (rec: unknown, opts: { standalone: boolean }) => boolean;
  }
  interface OnboardingWindow {
    ui: UiShape;
    Channels: { CHANNELS: { STORE: { GET: string; SET: string } } };
    OnboardingState: OnboardingStateShape;
    api: { invoke: (ch: string, ...args: unknown[]) => Promise<unknown> };
    i18n?: { t: (k: string, vars?: Record<string, unknown>) => string };
    App: { openTool: (id: string) => void };
    Onboarding?: unknown;
  }
  interface Step {
    icon: string;
    titleKey: string;
    bodyKey: string;
    hintKey: string;
    kbd?: string;
    actionKey?: string;
    action?: (close: (skipped?: boolean) => void) => void;
  }
  const w = Object(window) as unknown as OnboardingWindow;
  const { h, div, btn, icon, modal } = w.ui;
  const Channels = w.Channels;
  const S = w.OnboardingState;
  const K_KEY = 'onboard.guide';
  const T = (k: string, vars?: Record<string, unknown>): string => (w.i18n ? w.i18n.t(k, vars) : k);

  function isStandalone(): boolean {
    try {
      return new URLSearchParams(location.search).get('standalone') === '1';
    } catch (e) {
      return false;
    }
  }

  async function readState(): Promise<unknown> {
    try {
      return await w.api.invoke(Channels.CHANNELS.STORE.GET, K_KEY, null);
    } catch (e) {
      return null;
    }
  }

  async function writeState(opts: { skipped?: boolean }): Promise<void> {
    try {
      const rec = S.markDone(null, opts);
      await w.api.invoke(Channels.CHANNELS.STORE.SET, K_KEY, rec);
    } catch (e) {
      /* 写盘失败不阻断 */
    }
  }

  const STEPS: Step[] = [
    { icon: 'search', titleKey: 'onboard.step1Title', bodyKey: 'onboard.step1Body', hintKey: 'onboard.step1Hint', kbd: 'Ctrl K' },
    { icon: 'upload', titleKey: 'onboard.step2Title', bodyKey: 'onboard.step2Body', hintKey: 'onboard.step2Hint' },
    {
      icon: 'layers', titleKey: 'onboard.step3Title', bodyKey: 'onboard.step3Body', hintKey: 'onboard.step3Hint',
      actionKey: 'onboard.step3Action',
      action: (close) => {
        close();
        try { w.App.openTool('app-library'); } catch (e) { /* 打开失败不影响引导结束 */ }
      },
    },
  ];

  let openNow = false;

  function show(): void {
    if (openNow) return;
    if (document.querySelector('.modal-mask')) return;
    openNow = true;

    let index = 0;
    let settled = false;
    const body = div('onboard');
    const dots = div('onboard-dots');
    const stage = div('onboard-stage');
    body.appendChild(dots);
    body.appendChild(stage);
    const foot = div('onboard-foot');
    body.appendChild(foot);
    let api: { close: () => void } | null = null;

    const finish = (skipped?: boolean): void => {
      if (settled) return;
      settled = true;
      writeState({ skipped: skipped });
      if (api) api.close();
    };

    function paint(): void {
      const step = STEPS[index];
      dots.innerHTML = '';
      STEPS.forEach((_, i) => {
        dots.appendChild(h('span', { class: 'onboard-dot' + (i === index ? ' on' : '') }));
      });
      stage.innerHTML = '';
      const head = div('onboard-head');
      try { head.appendChild(icon(step.icon)); } catch (e) { /* 图标只是装饰 */ }
      head.appendChild(h('span', { class: 'onboard-count' }, T('onboard.progress', { i: index + 1, n: STEPS.length })));
      stage.appendChild(head);
      stage.appendChild(h('h3', { class: 'onboard-title' }, T(step.titleKey)));
      stage.appendChild(h('p', { class: 'onboard-body' }, T(step.bodyKey)));
      if (step.kbd) stage.appendChild(div('onboard-kbd', h('kbd', null, step.kbd)));
      if (step.hintKey) stage.appendChild(div('field-hint', T(step.hintKey)));

      foot.innerHTML = '';
      const skip = btn(T('onboard.skip'), 'btn-text', () => finish(true));
      skip.classList.add('onboard-skip');
      foot.appendChild(skip);
      foot.appendChild(div('onboard-grow'));
      if (index > 0) {
        foot.appendChild(btn(T('onboard.prev'), 'btn-secondary', () => { index--; paint(); }));
      }
      if (index === STEPS.length - 1) {
        foot.appendChild(btn(T('onboard.done'), 'btn-primary', () => finish(false)));
      } else {
        foot.appendChild(btn(T('onboard.next'), 'btn-primary', () => { index++; paint(); }));
      }
      if (step.actionKey && step.action) {
        foot.appendChild(btn(T(step.actionKey), 'btn-text', () => step.action && step.action(finish)));
      }
    }

    paint();
    api = modal({
      title: T('onboard.title'),
      body: body,
      width: 560,
      onClose: () => {
        openNow = false;
        if (!settled) { settled = true; writeState({ skipped: true }); }
      },
    });
  }

  function whenShellReady(fn: () => void, tries?: number): void {
    const left = typeof tries === 'number' ? tries : 60;
    if (document.querySelector('[data-nav="home"]')) { fn(); return; }
    if (left <= 0) return;
    requestAnimationFrame(() => whenShellReady(fn, left - 1));
  }

  async function boot(): Promise<void> {
    if (isStandalone()) return;
    const rec = await readState();
    if (!S.shouldShow(rec, { standalone: false })) return;
    whenShellReady(() => show());
  }

  w.Onboarding = { show, boot, isStandalone };
})();
