/* 工具页文案「snip」域：由 js/tools/i18n.js 在英文模式打开对应工具时按需加载。
 * 中文原文 → 英文；中文模式直接返回调用点字面量，不会加载本文件。 */
(function (root: ToolI18nChunkRoot) {
  'use strict';
  root.ToolI18n.define('snip', {
      '请在屏幕上拖动框选区域…（Esc 取消）': 'Drag to select a region on screen… (Esc to cancel)',
      '截图窗口已打开': 'Screenshot window opened',
      '已有截图正在进行，请先完成或取消': 'A screenshot is already in progress — finish or cancel it first',
      '截图未能启动': 'The screenshot could not be started',
      '截图标注': 'Snip & Annotate',
      '开始截图': 'Start snip',
      '拖动框选 → 工具条标注（矩形/箭头/画笔/文字/马赛克，可撤销）→ 复制 / 保存 / 贴图 / OCR':
        'Drag to select → annotate in the toolbar (box / arrow / pen / text / blur, undoable) → copy / save / pin / OCR',
      '完整链路：截图 → 标注 → 贴图置顶（悬浮参考）→ OCR 识别文字；托盘右键也可直接截图':
        'Full chain: snip → annotate → pin on top as a floating reference → OCR the text. You can also snip from the tray menu.',
      '快捷贴图': 'Quick pin',
      '贴剪贴板图片': 'Pin clipboard image',
      '已贴图': 'Pinned',
      '把剪贴板里的图片变成置顶小窗（Snipaste 式）':
        'Turn the clipboard image into an always-on-top window (Snipaste style)',
  });
})((typeof window !== 'undefined' ? window : globalThis) as unknown as ToolI18nChunkRoot);
