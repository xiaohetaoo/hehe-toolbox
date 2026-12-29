/* 工具页文案「festival」域：由 js/tools/i18n.js 在英文模式打开对应工具时按需加载。
 * 中文原文 → 英文；中文模式直接返回调用点字面量，不会加载本文件。 */
(function (root: ToolI18nChunkRoot) {
  'use strict';
  root.ToolI18n.define('festival', {
      '节日模块没有加载成功，请重启后再试。': 'The festivals module failed to load. Please restart and try again.',
      '保存失败：{e}': 'Could not save: {e}',
      '今天': 'Today',
      '未来 30 天': 'Next 30 days',
      '我的纪念日': 'My dates',
      '例如：妈妈的生日': "e.g. Mum's birthday",
      '{m} 月': 'Month {m}',
      '{d} 日': 'Day {d}',
      '添加': 'Add',
      '先给这个日子起个名字': 'Give this date a name first',
      '这一条已经在列表里了': 'That one is already in the list',
      '最多只能保存 40 条纪念日': 'You can save up to 40 dates',
      '已添加：{name}': 'Added: {name}',
      '名称': 'Name',
      '日期': 'Date',
      '纪念日按「每年这一天」重复，不需要写年份；2 月 29 日在平年按 3 月 1 日算。':
        'Dates repeat every year, so no year is needed; 29 February falls on 1 March in common years.',
      '显示': 'Display',
      '在首页顶部显示「今天是什么日子」': 'Show "what day is it" at the top of the home page',
      '首页横幅': 'Home banner',
      '只在今天确实是节日、或 7 天内有过纪念日时出现；也可以当天点「×」收起。':
        'Only appears when today is a festival or a date is within 7 days; you can also dismiss it for the day with ×.',
      '农历{m}{d}': 'Lunar {m}{d}',
      '今天不是节日。下面是最近会遇到的几个。': 'No festival today. Here is what comes next.',
      '未来 30 天没有节日，也没有纪念日。': 'No festivals or dates in the next 30 days.',
      '明天': 'Tomorrow',
      '还有 {n} 天': 'In {n} days',
      '还没有添加纪念日。上面填个名字和日期就能加。': 'No dates yet. Fill in a name and a date above.',
      '删除': 'Delete',
      '已删除': 'Deleted',
      '正在读取农历…': 'Reading the lunar calendar…',
      '读取失败：{e}': 'Could not read: {e}',
  });
})((typeof window !== 'undefined' ? window : globalThis) as unknown as ToolI18nChunkRoot);
