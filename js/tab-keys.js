/* 标签栏键盘模型（渲染层）。
 *
 * ============ 为什么单独一个文件 ============
 * 标签栏的 roving tabindex / 方向键 / Home-End / Delete 是一套完整的交互语义，
 * 塞在 app.js 的 renderTabs 里会让那个循环再长三十行 —— 而 app.js 已有行数
 * 棘轮（scripts/maintainability-baseline.json）。更实际的理由是：这套逻辑
 * 与"标签怎么画"无关，只与"标签栏里按键该干什么"有关，抽出来以后
 * 独立可读、也能被单独验证。
 *
 * ============ 语义（对齐 WAI-ARIA tabs 模式）============
 *   · 整栏只有一个标签在 Tab 序列里（roving tabindex = 0），其余 -1；
 *   · ←/→ 切相邻标签并激活（automatic activation）；
 *   · Home/End 跳首尾；
 *   · Delete 关闭当前标签；
 *   · role=tab + aria-selected 表达选中态，读屏器不必靠视觉判断。
 * 激活与关闭由调用方注入（app.js 传 showView / closeTab），本文件不碰全局状态。
 */
(function () {
  'use strict';

  /**
   * 给一个标签元素装上键盘语义。
   * @param {HTMLElement} tab 标签元素（必须已带 data-tool-id）
   * @param {HTMLElement} bar 标签栏容器（用来现算邻居）
   * @param {boolean} active 是否为当前标签
   * @param {(toolId: string) => void} activate 激活某个标签
   * @param {() => void} close 关闭当前标签
   */
  function bind(tab, bar, active, activate, close) {
    if (!tab || !bar) return;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-selected', active ? 'true' : 'false');
    tab.tabIndex = active ? 0 : -1;
    tab.addEventListener('keydown', (e) => {
      /* 只处理落在标签自身上的按键：里面的关闭按钮有自己的处理。 */
      if (e.target !== tab) return;
      const tabs = Array.prototype.slice.call(bar.querySelectorAll('.tab'));
      const i = tabs.indexOf(tab);
      if (i < 0) return;
      let next = null;
      if (e.key === 'ArrowRight') next = tabs[(i + 1) % tabs.length];
      else if (e.key === 'ArrowLeft') next = tabs[(i - 1 + tabs.length) % tabs.length];
      else if (e.key === 'Home') next = tabs[0];
      else if (e.key === 'End') next = tabs[tabs.length - 1];
      else if (e.key === 'Delete') { e.preventDefault(); close(); return; }
      if (!next) return;
      e.preventDefault();
      /* 邻居的 id 在事件发生时从 DOM 读：标签会随开合重排，
       * 闭包里存下的旧索引会指向已经不在那儿的元素。 */
      const nextId = next.dataset.toolId;
      if (nextId) activate(nextId);
      try { next.focus(); } catch (err) { /* 元素被重画，焦点交给浏览器 */ }
    });
  }

  window.TabKeys = { bind };
})();