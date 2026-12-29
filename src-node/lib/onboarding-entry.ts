/* 设置页新手引导入口（TypeScript 源）。 */
export interface OnboardingWin { Onboarding?: { show?: () => void } }
export interface OnboardingEntryDeps {
  ui: { div: (...args: unknown[]) => unknown; btn: (...args: unknown[]) => unknown };
  T: (key: string) => string;
  win?: OnboardingWin | null;
}
export function build(deps: OnboardingEntryDeps): unknown | null {
  const { ui, T, win } = deps;
  const OB = win && win.Onboarding;
  if (!OB || typeof OB.show !== 'function') return null;
  const { div, btn } = ui;
  return div('set-row',
    div('', div('set-label', T('settings.guide')), div('set-desc', T('settings.guideDesc'))),
    div('set-control', btn(T('settings.guideOpen'), 'btn-sm btn-secondary', () => { if (OB.show) OB.show(); }, 'help')));
}