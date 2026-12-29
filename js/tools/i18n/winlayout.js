/* 工具页文案「winlayout」域：由 js/tools/i18n.js 在英文模式打开对应工具时按需加载。
 * 中文原文 → 英文；中文模式直接返回调用点字面量，不会加载本文件。 */
(function (root) {
    'use strict';
    root.ToolI18n.define('winlayout', {
        ' 个成功、': ' succeeded, ',
        ' 个拒绝移动': ' refused to move',
        ' 个窗口': ' windows',
        ' 个窗口，将按「': ' windows, arranged as "',
        '」排列': '"',
        '像素': 'px',
        '先勾选要排列的窗口': 'Select the windows to arrange first',
        '全选': 'Select all',
        '刷新': 'Refresh',
        '勾选要排列的窗口（顺序即从左到右 / 从上到下的顺序）': 'Select windows to arrange (selection order = left-to-right / top-to-bottom)',
        '已排列 ': 'Arranged ',
        '已选 ': 'Selected ',
        '布局': 'Layout',
        '布局：': 'Layout: ',
        '应用': 'Apply',
        '排列中…': 'Arranging…',
        '排列这些窗口': 'Arrange these windows',
        '最小化或最大化的窗口会先恢复再移动 —— 这是 Win32 的要求。': 'Minimized or maximized windows are restored before moving — a Win32 requirement.',
        '枚举窗口失败：': 'Failed to list windows: ',
        '清空选择': 'Clear selection',
        '窗口': 'Window',
        '窗口会被摆到主显示器的工作区（不含任务栏）。': 'Windows are placed in the primary display\'s work area (excluding the taskbar).',
        '窗口间距': 'Window gap',
        '还没有枚举窗口，点上面的「刷新」': 'No windows listed yet — click Refresh above',
        '左右分屏': 'Split left/right',
        '上下分屏': 'Split top/bottom',
        '四宫格': '4-grid',
        '三分（左大右两小）': '3-pane (large left, two small right)',
        '主窗左、其余右列': 'Main window left, rest stacked right',
        '层叠（依次错开）': 'Stacked (cascading)',
    });
})((typeof window !== 'undefined' ? window : globalThis));
