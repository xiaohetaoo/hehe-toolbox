/* 工具页文案「qr」域：由 js/tools/i18n.js 在英文模式打开对应工具时按需加载。
 * 中文原文 → 英文；中文模式直接返回调用点字面量，不会加载本文件。 */
(function (root: ToolI18nChunkRoot) {
  'use strict';
  root.ToolI18n.define('qr', {
      '输入文本、网址、WiFi 信息等…': 'Enter text, a URL, Wi-Fi info, …',
      '640px（高清）': '640px (HD)',
      '容错 L': 'Level L',
      '容错 M': 'Level M',
      '容错 Q': 'Level Q',
      '容错 H': 'Level H',
      '生成失败：返回数据无效': 'Generation failed: invalid response data',
      '生成的二维码': 'Generated QR code',
      '待识别的图片': 'Image to decode',
      '输入内容后自动生成': 'Type something and it generates automatically',
      '保存 PNG': 'Save PNG',
      '请先生成二维码': 'Generate a QR code first',
      '已保存：{p}': 'Saved: {p}',
      '内容': 'Content',
      '尺寸': 'Size',
      '容错': 'Error correction',
      '二维码': 'QR code',
      '拖入或选择二维码图片': 'Drop a QR code image, or click to choose',
      '还没有选择图片': 'No image selected yet',
      '图片': 'Images',
      '识别结果…': 'Decoded result…',
      '识别成功': 'Decoded successfully',
      '未识别到二维码，请确保图片清晰完整':
        'No QR code found — make sure the image is clear and complete',
      '二维码识别引擎加载失败：': 'Failed to load the QR decoder: ',
      '图片加载失败，请确认文件是有效的图片':
        'Failed to load the image — make sure the file is a valid image',
      '图片尺寸无效，请换一张图片':
        'Invalid image size — choose another image',
      '图片过大，请先缩小到 1600 万像素以内再识别':
        'Image too large — shrink it below 16 megapixels and try again',
      '二维码识别失败：': 'QR decode failed: ',
      '图片加载失败，请确认剪贴板里是有效的图片':
        'Failed to load the image — make sure the clipboard contains a valid image',
      '从剪贴板识别': 'Decode from clipboard',
      '剪贴板中没有图片': 'No image in the clipboard',
      '剪贴板图片': 'Clipboard image',
      '选择图片': 'Choose image',
      '识别结果': 'Result',
      '复制': 'Copy',
      '打开链接': 'Open link',
      '识别结果不是 http/https 链接': 'The decoded text is not an http/https link',
  });
})((typeof window !== 'undefined' ? window : globalThis) as unknown as ToolI18nChunkRoot);
