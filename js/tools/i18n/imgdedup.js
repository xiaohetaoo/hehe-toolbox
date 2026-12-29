/* 工具页文案「imgdedup」域：由 js/tools/i18n.js 在英文模式打开对应工具时按需加载。
 * 中文原文 → 英文；中文模式直接返回调用点字面量，不会加载本文件。 */
(function (root) {
    'use strict';
    root.ToolI18n.define('imgdedup', {
        ' 张图片': ' images',
        '上一次扫描已停止，可重新开始': 'The previous scan stopped — you can start again',
        '停止': 'Stop',
        '发现 {v0} 组相似图片': 'Found {v0} groups of similar images',
        '发现 {v0} 组相似（共 {v1} 张参与）{v2}': 'Found {v0} similar groups ({v1} images checked){v2}',
        '图片不足 2 张': 'Fewer than 2 images',
        '图片不足 2 张，请选择至少 2 张图片': 'Fewer than 2 images — choose at least 2 images',
        '图片文件夹': 'Image folder',
        '已停止': 'Stopped',
        '已停止，结果基于已处理的部分': 'Stopped — results are based on the portion already processed',
        '已拖入 ': 'Dropped ',
        '已离开页面，扫描已停止': 'Left the page — scanning stopped',
        '打开目录选择框失败：': 'Failed to open the folder picker: ',
        '无法在资源管理器中定位：': 'Cannot locate in File Explorer: ',
        '未发现相似图片（{v0} 张，阈值 {v1}）{v2}': 'No similar images found ({v0} images, threshold {v1}){v2}',
        '未选择': 'Not selected',
        '查找相似': 'Find similar',
        '比对中…': 'Comparing…',
        '汉明距离阈值，越小越严格': 'Hamming distance threshold — smaller is stricter',
        '点击在资源管理器中定位': 'Click to reveal in File Explorer',
        '相似阈值': 'Similarity threshold',
        '第 {v0} 组 · {v1} 张': 'Group {v0} · {v1} images',
        '至少拖入 2 张图片才能查找相似': 'Drop at least 2 images to search for similar ones',
        '计算指纹 {v0}/{v1}': 'Computing fingerprints {v0}/{v1}',
        '请先选择文件夹，或把图片拖入本页': 'Choose a folder or drop images onto this page first',
        '读取图片…': 'Reading images…',
        '选择文件夹…': 'Choose folder…',
        '（已停止：只处理了前 {v0} / {v1} 张，结果可能不完整）': '(Stopped: only the first {v0} / {v1} images were processed; results may be incomplete)',
    });
})((typeof window !== 'undefined' ? window : globalThis));
