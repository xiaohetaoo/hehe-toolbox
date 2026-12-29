/* 工具页文案「exif」域：由 js/tools/i18n.js 在英文模式打开对应工具时按需加载。
 * 中文原文 → 英文；中文模式直接返回调用点字面量，不会加载本文件。 */
(function (root: ToolI18nChunkRoot) {
  'use strict';
  root.ToolI18n.define('exif', {
      '拖入 JPEG 照片查看 EXIF': 'Drop a JPEG photo to inspect its EXIF',
      '还没有选择照片': 'No photo selected yet',
      '照片': 'Photos',
      '未找到 EXIF 信息（可能已被清除或不是照片）':
        'No EXIF data found — it may have been stripped, or this is not a photo',
      '清除 EXIF 并保存副本': 'Strip EXIF and save a copy',
      '已保存无 EXIF 副本：{p}': 'Saved EXIF-free copy: {p}',
      '保存失败：{e}': 'Save failed: {e}',
      '已离开页面，读取已中断': 'Left the page — the read was cancelled',
  });
})((typeof window !== 'undefined' ? window : globalThis) as unknown as ToolI18nChunkRoot);
