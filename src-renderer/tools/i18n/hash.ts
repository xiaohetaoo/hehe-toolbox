/* 工具页文案「hash」域：由 js/tools/i18n.js 在英文模式打开对应工具时按需加载。
 * 中文原文 → 英文；中文模式直接返回调用点字面量，不会加载本文件。 */
(function (root: ToolI18nChunkRoot) {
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
      '粘贴期望的校验值（MD5/SHA1/SHA256/SHA512，可选）': 'Paste expected checksum (MD5/SHA1/SHA256/SHA512, optional)',
      '校验值只能包含十六进制字符 0-9、a-f': 'Checksum may only contain hex characters 0-9, a-f',
      '长度应为 32（MD5）/40（SHA1）/64（SHA256）/128（SHA512）位十六进制（当前 {n} 位）': 'Length must be 32 (MD5) / 40 (SHA1) / 64 (SHA256) / 128 (SHA512) hex chars (currently {n})',
      '前缀标注为 {a}，但长度对应 {b}': 'Prefix says {a}, but the length matches {b}',
      '可选：粘贴官方校验值（32/40/64/128 位十六进制），算完自动比对': 'Optional: paste the official checksum (32/40/64/128 hex chars) to compare automatically',
      '已识别 {algo}（{n} 位十六进制）': 'Detected {algo} ({n} hex chars)',
      '文本模式不计算 SHA512，请切到文件校验': 'Text mode does not compute SHA512; switch to file checksum',
      '✓ 校验一致（{algo}）': '✓ Checksum matches ({algo})',
      '✗ 与期望值不一致（{algo}）': '✗ Does not match the expected value ({algo})',
      '期望校验值（可选）': 'Expected checksum (optional)',
  });
})((typeof window !== 'undefined' ? window : globalThis) as unknown as ToolI18nChunkRoot);
