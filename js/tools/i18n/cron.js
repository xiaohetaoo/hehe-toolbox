/* 工具页文案「cron」域：由 js/tools/i18n.js 在英文模式打开对应工具时按需加载。
 * 中文原文 → 英文；中文模式直接返回调用点字面量，不会加载本文件。 */
(function (root) {
  'use strict';
  root.ToolI18n.define('cron', {
      '5 段 Cron：分 时 日 月 周，例如 0 9 * * 1-5': '5-field cron: minute hour day month weekday, e.g. 0 9 * * 1-5',
      '请输入 Cron 表达式': 'Enter a cron expression',
      'Cron 解析模块未加载': 'Cron parser module is not loaded',
      '表达式': 'Expression',
      '分钟': 'Minute',
      '小时': 'Hour',
      '日': 'Day',
      '月': 'Month',
      '周': 'Weekday',
      '✓ 解析通过 · 接下来 {n} 次触发': '✓ Parsed · next {n} runs',
      '✓ 解析通过，但未来 9 年内没有匹配时间': '✓ Parsed, but no matching time in the next 9 years',
      '显示次数': 'Show',
      '解析': 'Parse',
      '每 15 分钟': 'Every 15 minutes',
      '工作日 9 点': 'Weekdays at 9:00',
      '展开结果': 'Expanded fields',
      '接下来触发时间（本地时区）': 'Next run times (local time zone)',
      '日与周同时受限时按“或”匹配（Vixie cron 语义）；支持 @hourly 等宏。': 'When both day and weekday are restricted they match with OR (Vixie cron); macros such as @hourly are supported.',
  });
})(typeof window !== 'undefined' ? window : globalThis);
