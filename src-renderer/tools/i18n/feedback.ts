/* 工具页文案「feedback」域：由 js/tools/i18n.js 在英文模式打开对应工具时按需加载。
 * 中文原文 → 英文；中文模式直接返回调用点字面量，不会加载本文件。 */
(function (root: ToolI18nChunkRoot) {
  'use strict';
  root.ToolI18n.define('feedback', {
      '诊断模块没有加载成功，请重启后再试。': 'The diagnostics module failed to load. Please restart and try again.',
      '发生了什么？例如：点了「开始压缩」没反应，界面也没报错。':
        'What happened? e.g. I clicked Start and nothing happened, with no error shown.',
      '正在收集诊断信息…': 'Collecting diagnostics…',
      '复制诊断文本': 'Copy report',
      '另存为 .txt': 'Save as .txt',
      '已保存：{p}': 'Saved: {p}',
      '重新采集': 'Collect again',
      '在反馈里附带诊断信息': 'Include diagnostics in the report',
      '反馈与诊断': 'Feedback & Diagnostics',
      '先说清楚遇到了什么，再把下面这段诊断一起发出来 —— 有版本和引擎状态，才能判断是不是环境问题。':
        'Describe what happened first, then send the report below — version and engine state decide whether this is an environment problem.',
      '类型': 'Type',
      '诊断信息': 'Diagnostics',
      '附带诊断': 'Include diagnostics',
      '这段文字里不含用户名与主机名；路径中的账户名会被替换成 %USER%。':
        'This text contains no user or host name; account names in paths become %USER%.',
      '（未填写描述）': '(no description)',
  });
})((typeof window !== 'undefined' ? window : globalThis) as unknown as ToolI18nChunkRoot);
