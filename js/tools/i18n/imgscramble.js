/* 工具页文案「imgscramble」域：由 js/tools/i18n.js 在英文模式打开对应工具时按需加载。
 * 中文原文 → 英文；中文模式直接返回调用点字面量，不会加载本文件。 */
(function (root) {
    'use strict';
    root.ToolI18n.define('imgscramble', {
        ' 张，输出：': ' images, output: ',
        ' 张：': ' images: ',
        '停止': 'Stop',
        '同一张图必须用同一密钥才能还原': 'The same key is required to restore an image',
        '图片过大（单边上限 32767 像素 / 超过 1600 万像素）': 'Image too large (max 32767 px per side / 16 megapixels)',
        '图片过大（单边上限 32767 像素 / 超过 1600 万像素），请先压缩': 'Image too large (max 32767 px per side / 16 megapixels) — compress it first',
        '处理选项': 'Options',
        '失败 ': 'Failed ',
        '完成 ': 'Done ',
        '密钥': 'Key',
        '密钥（还原时必须一模一样）': 'Key (must match exactly to restore)',
        '已停止：已处理的结果已保留在输出目录': 'Stopped: processed results are kept in the output folder',
        '开始处理': 'Start processing',
        '打开目录选择框失败：': 'Failed to open the folder picker: ',
        '拖入或选择要处理的图片（可多选）': 'Drop or choose images to process (multiple allowed)',
        '模式': 'Mode',
        '混淆只打乱像素位置，图片的统计特征仍在，有意的攻击者可以恢复大致轮廓。': 'Scrambling only shuffles pixel positions; statistical features remain, so a determined attacker can recover the rough outline.',
        '混淆（打乱）': 'Scramble',
        '真需要保密请用「文件加密解密」（AES-256）把整个文件加密。': 'For real confidentiality, use File Encryption (AES-256) to encrypt the whole file.',
        '视觉混淆不是加密': 'Visual scrambling is not encryption',
        '请先添加图片': 'Add images first',
        '请填写密钥': 'Enter a key',
        '还原': 'Restore',
        '选择图片': 'Choose images',
        '预览': 'Preview',
    });
})((typeof window !== 'undefined' ? window : globalThis));
