'use strict';
/* 设置 → 关于 里的「新手引导」入口。
 *
 * ============ 为什么单独抽一个文件 ============
 * 用户要求「新手教程默认不显示，保留在设置里可查看」：
 *   · js/onboarding.js 不再在 DOMContentLoaded 时自动弹（boot 不再被调用）；
 *   · 设置 → 关于 里加一行 set-row，点「查看引导」调用 window.Onboarding.show()。
 * 但 lib/settings-panel.js 顶着巨型文件棘轮（基线 2183 行），
 * 在 drawAbout 里直接写这段会撞红（实测 2191 行）。
 * 抽成独立模块后：
 *   · settings-panel.js 里只剩一行 `body.appendChild(OnboardingEntry.build(...))`
 *   · 可只用假 ui/win 在 Node 里单测按钮行为（不必启动 Electron）
 *
 * ============ 行为契约 ============
 *   · 只要 window.Onboarding.show 存在，按钮点击就调用它（同一个 show 也被
 *     Ctrl+K 的「新手引导」命令使用）；
 *   · window.Onboarding 缺失（引导脚本没加载）时整行不渲染 —— 不留死按钮；
 *   · 不写 store：看过与否由 onboarding.js 的 writeState 在弹窗关闭时处理。
 */

/**
 * 画「新手引导」的 set-row。
 *
 * @param {object} deps
 * @param {{div: Function, btn: Function}} deps.ui
 * @param {(key: string) => string} deps.T
 * @param {any} deps.win   window / globalThis（取 Onboarding）
 * @returns {HTMLElement|null} Onboarding.show 不可用时返回 null
 */
function build(deps) {
  const { ui, T, win } = deps;
  const OB = win && win.Onboarding;
  if (!OB || typeof OB.show !== 'function') return null;
  const { div, btn } = ui;
  const row = div('set-row',
    div('', div('set-label', T('settings.guide')), div('set-desc', T('settings.guideDesc'))),
    div('set-control', btn(T('settings.guideOpen'), 'btn-sm btn-secondary', () => OB.show(), 'help')));
  return row;
}

const api = { build };
if (typeof module === 'object' && module && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') globalThis.OnboardingEntry = api;
