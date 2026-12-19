/* 工具页文案「hash」域：由 js/tools/i18n.js 在英文模式打开对应工具时按需加载。
 * 中文原文 → 英文；中文模式直接返回调用点字面量，不会加载本文件。 */
(function (root) {
  'use strict';
  root.ToolI18n.define('hash', {
      '文件校验': 'File',
      '文本校验': 'Text',
      '拖入文件进行校验，或点击选择': 'Drop files to hash, or click to choose',
      '还没有添加文件': 'No files added yet',
      '计算失败: {e}': 'Failed: {e}',
      '复制': 'Copy',
      '模式': 'Mode',
      '输入文本…': 'Enter text…',
  });
})(typeof window !== 'undefined' ? window : globalThis);
