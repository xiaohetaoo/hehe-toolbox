/* 首次使用引导：三步，可跳过，可重看。
 *
 * ============ 不自动弹（用户明确要求）============
 * 「新手教程默认不显示，保留在设置里可查看」——所以 DOMContentLoaded 时
 * **不再**调 boot() 自动弹窗，用户首次打开应用看到的是干净的首页。
 * 想看的人自己找得到：
 *   · 设置 → 关于 → 「新手引导」按钮（drawAbout 里调用 window.Onboarding.show）
 *   · Ctrl+K 搜「新手引导」（见 js/cmdk.js）
 * 旧行为（没看过就弹）的判定保留在 lib/onboarding-state.js 的 shouldShow 里，
 * 但不再驱动自动弹窗；boot() 仍导出，但这里不再调用。
 *
 * ============ 为什么是三步而不是一次导览 ============
 * 这个工具箱有 130 多个工具。真正的入门成本不是「不会用某个工具」，
 * 而是「不知道东西藏在哪」。所以引导只回答三个问题，每步一句话 + 一个动作：
 *   ① 怎么找东西：Ctrl+K 搜一切（这是最高频的操作，必须第一步）；
 *   ② 文件打不开怎么办：拖到窗口任意位置（第二高频，也最不容易被发现）；
 *   ③ 缺引擎怎么办：依赖安装 / 软件库（第一次用到 FFmpeg 或 Office 时才卡住）。
 *
 * ============ 跳过是硬要求 ============
 * 「跳过」在每一步都可见（不藏在最后一页，也不做成小字链接）；
 * 关掉弹窗（右上角 ×、按 Esc、点遮罩）等同于跳过。
 * 跳过/看完都会写进 store（onboard.guide），只作记录，不影响任何行为。
 *
 * ============ 什么时候弹 ============
 * 只有用户主动点「新手引导」或命令面板搜到它时才弹（show 调用即显示）。
 * 这里的职责只有「画弹窗 → 写状态」。
 */
(function () {
  const { h, div, btn, icon, modal } = window.ui;
  const Channels = window.Channels;
  const S = window.OnboardingState;
  const K_KEY = 'onboard.guide';

  const T = (k, vars) => (window.i18n ? window.i18n.t(k, vars) : k);

  function isStandalone() {
    try {
      return new URLSearchParams(location.search).get('standalone') === '1';
    } catch (e) {
      return false;
    }
  }

  async function readState() {
    try {
      return await window.api.invoke(Channels.CHANNELS.STORE.GET, K_KEY, null);
    } catch (e) {
      return null;
    }
  }

  async function writeState(opts) {
    try {
      const rec = S.markDone(null, opts);
      await window.api.invoke(Channels.CHANNELS.STORE.SET, K_KEY, rec);
    } catch (e) {
      /* 写盘失败不阻断：这次会话不再弹（内存里已标记），下次再试。 */
    }
  }

  /* 三步的内容。action 是可选的「带我去看看」按钮：点了先关引导再跳页，
   * 否则弹窗会盖在新页面上，用户以为按钮没反应。 */
  const STEPS = [
    {
      icon: 'search',
      titleKey: 'onboard.step1Title',
      bodyKey: 'onboard.step1Body',
      hintKey: 'onboard.step1Hint',
      kbd: 'Ctrl K',
    },
    {
      icon: 'upload',
      titleKey: 'onboard.step2Title',
      bodyKey: 'onboard.step2Body',
      hintKey: 'onboard.step2Hint',
    },
    {
      icon: 'layers',
      titleKey: 'onboard.step3Title',
      bodyKey: 'onboard.step3Body',
      hintKey: 'onboard.step3Hint',
      actionKey: 'onboard.step3Action',
      action: (close) => {
        close();
        try { window.App.openTool('app-library'); } catch (e) { /* 打开失败不影响引导结束 */ }
      },
    },
  ];

  let openNow = false;

  /**
   * 打开引导。**调用即显示**，不在这里再判「看过没有」——
   * 那是 boot() 的职责；命令面板要「重看一遍」时必须能直接打开。
   */
  function show() {
    if (openNow) return;
    /* 已经有一个弹窗开着（比如用户正在重命名），不要把他正在做的事顶掉。
     * 不写状态 —— 下次启动还会提示，而不是被这次偶遇永久吞掉。 */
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

    let api = null;

    const finish = (skipped) => {
      if (settled) return;
      settled = true;
      writeState({ skipped: skipped });
      if (api) api.close();
    };

    function paint() {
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
      const spacer = div('onboard-grow');
      foot.appendChild(spacer);
      if (index > 0) {
        foot.appendChild(btn(T('onboard.prev'), 'btn-secondary', () => { index--; paint(); }));
      }
      if (index === STEPS.length - 1) {
        foot.appendChild(btn(T('onboard.done'), 'btn-primary', () => finish(false)));
      } else {
        foot.appendChild(btn(T('onboard.next'), 'btn-primary', () => { index++; paint(); }));
      }
      if (step.actionKey && step.action) {
        foot.appendChild(btn(T(step.actionKey), 'btn-text', () => step.action(finish)));
      }
    }

    paint();
    api = modal({
      title: T('onboard.title'),
      body: body,
      width: 560,
      onClose: () => {
        openNow = false;
        /* 没点「开始使用」就关掉了（× / Esc / 点遮罩）—— 按跳过记，
         * 否则用户每次启动都会被同一个弹窗拦一次。 */
        if (!settled) { settled = true; writeState({ skipped: true }); }
      },
    });
  }

  /* 等外壳画出来再弹。buildShell 在 app.js 的 DOMContentLoaded 里同步跑，
   * 而本文件的监听注册得比它晚（index.html 里排在 app.js 之后），
   * 正常情况下第一次 rAF 就已经有导航了；仍保留轮询，因为独立窗口
   * 与慢机器上首帧可能更晚。最多等 60 帧（约 1 秒），等不到就放弃这一次
   * （不写状态，下次启动还会提示）。 */
  function whenShellReady(fn, tries) {
    const left = typeof tries === 'number' ? tries : 60;
    if (document.querySelector('[data-nav="home"]')) { fn(); return; }
    if (left <= 0) return;
    requestAnimationFrame(() => whenShellReady(fn, left - 1));
  }

  async function boot() {
    /* 【不自动弹】用户要求「新手教程默认不显示，保留在设置里可查看」。
     * 原来这里会在首次启动时自动弹窗；现在 boot() 保留导出（命令面板/测试
     * 若需要仍可调用），但 DOMContentLoaded 不再触发它。 */
    if (isStandalone()) return;
    const rec = await readState();
    if (!S.shouldShow(rec, { standalone: false })) return;
    whenShellReady(() => show());
  }

  window.Onboarding = { show, boot, isStandalone };
  /* 【曾经在这里自动弹】document.addEventListener('DOMContentLoaded', () => { boot().catch(() => {}); });
   * 已按用户要求移除：引导默认不显示，只在设置 → 关于 或 Ctrl+K 里手动打开。 */
})();