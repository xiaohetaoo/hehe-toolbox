/* 工具页文案「ophistory」域：由 js/tools/i18n.js 在英文模式打开对应工具时按需加载。
 * 中文原文 → 英文；中文模式直接返回调用点字面量，不会加载本文件。 */
(function (root: ToolI18nChunkRoot) {
  'use strict';
  root.ToolI18n.define('ophistory', {
      '操作记录': 'Action history',
      '操作记录模块没有加载成功，请重启后再试。': 'The action-history module did not load. Please restart and try again.',
      '读取操作记录…': 'Loading action history…',
      '还没有操作记录。保存 Hosts、禁用自启项、切换右键菜单等操作后会出现在这里。': 'No actions yet. Saving hosts, disabling startup apps or switching the context menu will appear here.',
      '已撤销': 'Undone',
      '撤销': 'Undo',
      '撤销这次操作': 'Undo this action',
      '将撤销「{v0}」。确定继续？': 'Undo "{v0}"?',
      '撤销失败：': 'Undo failed: ',
    '清除失败：': 'Clear failed: ',
      '这条记录没有自动撤销，请到对应页面手动恢复': 'No automatic undo for this entry; restore it manually on the matching page',
      '刷新': 'Refresh',
      '清除记录': 'Clear history',
      '清除操作记录': 'Clear action history',
      '只清除这份列表，不会改动已经生效的系统设置。确定继续？': 'This only clears the list and does not change any system settings already applied. Continue?',
      '清除': 'Clear',
      '已清除': 'Cleared',
      '这里记录通过本工具改动过的系统设置。点「撤销」会恢复到改动前的状态；撤销前请先看清标题和时间。': 'System settings changed through this toolbox are recorded here. Click Undo to restore the previous state; check the title and time first.',
  });
})((typeof window !== 'undefined' ? window : globalThis) as unknown as ToolI18nChunkRoot);
