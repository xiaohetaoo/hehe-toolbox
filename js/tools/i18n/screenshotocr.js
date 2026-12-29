/* 工具页文案「screenshotocr」域：由 js/tools/i18n.js 在英文模式打开对应工具时按需加载。
 * 中文原文 → 英文；中文模式直接返回调用点字面量，不会加载本文件。 */
(function (root) {
    'use strict';
    root.ToolI18n.define('screenshotocr', {
        '粘贴截图（Win+Shift+S 后点这里）': 'Paste screenshot (press Win+Shift+S, then click here)',
        '拖入或选择图片（PNG/JPG）': 'Drop or choose an image (PNG/JPG)',
        '剪贴板图片': 'From clipboard',
        '剪贴板中没有图片': 'No image in the clipboard',
        '已读取剪贴板截图': 'Screenshot read from clipboard',
        '开始识别': 'Start OCR',
        '识别完成': 'OCR finished',
        '✓ 识别完成（置信度 {c}%）': '✓ OCR finished (confidence {c}%)',
        '识别失败：': 'OCR failed: ',
        '识别结果将显示在这里，可直接编辑…': 'Recognised text appears here and is editable…',
        '复制结果': 'Copy result',
        '语言': 'Language',
        '仅中文（简体）': 'Chinese (Simplified) only',
        '仅英文': 'English only',
        '中文（简体）+ 英文': 'Chinese (Simplified) + English',
        '初始化 OCR 引擎（首次识别需下载语言包，请耐心等待）…': 'Initialising the OCR engine (the first run downloads a language pack, please wait)…',
        '处理中': 'Working',
        '请先提供图片': 'Provide an image first',
        '上一次识别还没结束': 'The previous OCR run is still going',
        'OCR 引擎未加载，请重启应用': 'The OCR engine did not load; please restart the app',
        'OCR 引擎加载失败：': 'Failed to load the OCR engine: ',
        '图片': 'Image',
        '识别': 'OCR',
    });
})((typeof window !== 'undefined' ? window : globalThis));
