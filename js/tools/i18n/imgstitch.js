/* 工具页文案「imgstitch」域：由 js/tools/i18n.js 在英文模式打开对应工具时按需加载。
 * 中文原文 → 英文；中文模式直接返回调用点字面量，不会加载本文件。 */
(function (root) {
    'use strict';
    root.ToolI18n.define('imgstitch', {
        '添加图片': 'Add images',
        '按顺序拖入多张截图（可多选）': 'Drop screenshots in order (multi-select supported)',
        '已忽略 {n} 个非图片文件': 'Ignored {n} non-image file(s)',
        '纵向拼接 ↓': 'Stitch vertically ↓',
        '横向拼接 →': 'Stitch horizontally →',
        '上移': 'Move up',
        '下移': 'Move down',
        '保存 PNG': 'Save PNG',
        '正在拼接，请稍候': 'Stitching, please wait',
        '至少需要两张图片': 'At least two images are required',
        '无法拼接：画布超出上限': 'Cannot stitch: canvas size limit exceeded',
        '有图片无法解码：': 'Some images could not be decoded: ',
        '拼接失败：': 'Stitch failed: ',
        '已保存：': 'Saved: ',
        '<div class="field-hint">正在解码图片…</div>': '<div class="field-hint">Decoding images…</div>',
        /* 带进度的两条（数字无法整句做 key，调用方拆成「前缀 + 变量 + …」） */
        '正在解码图片 ': 'Decoding image ',
        '正在绘制 ': 'Drawing ',
        '可以这样做：\n': 'You can try: \n',
        '• 先分批拼接：每 5~10 张拼成一张，再把结果继续拼\n': '• Stitch in batches: combine every 5–10 images, then stitch the results\n',
        '• 竖向拼接时，检查是否有某张图特别高（它决定整体高度）': '• When stitching vertically, check whether one image is unusually tall (it sets the total height)',
        '• 或者先用「图片批量处理」把每张缩小一半再拼\n': '• Or use "Batch Image Processing" to halve each image first\n',
        '拼接': 'Stitch',
    });
})((typeof window !== 'undefined' ? window : globalThis));
