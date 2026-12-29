'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["OnboardingEntry"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.build = build;
  function build(deps) {
      const { ui, T, win } = deps;
      const OB = win && win.Onboarding;
      if (!OB || typeof OB.show !== 'function')
          return null;
      const { div, btn } = ui;
      return div('set-row', div('', div('set-label', T('settings.guide')), div('set-desc', T('settings.guideDesc'))), div('set-control', btn(T('settings.guideOpen'), 'btn-sm btn-secondary', () => { if (OB.show)
          OB.show(); }, 'help')));
  }

  return exports;
});
