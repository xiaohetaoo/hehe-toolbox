/* 工具页文案「videoframes」域：由 js/tools/i18n.js 在英文模式打开对应工具时按需加载。
 * 中文原文 → 英文；中文模式直接返回调用点字面量，不会加载本文件。 */
(function (root) {
    'use strict';
    root.ToolI18n.define('videoframes', {
        '已离开页面，本次截帧结果不再写回': 'Left the page; this frame extraction result will not be written back',
        '拖入或选择视频文件': 'Drop or choose a video file',
        '还没有选择视频': 'No video selected yet',
        '视频': 'Video',
        '抽单帧（指定时间点）': 'Extract one frame (at a timestamp)',
        '按间隔批量导出帧序列': 'Export a frame sequence at an interval',
        '时:分:秒 或 秒数': 'HH:MM:SS or seconds',
        '每 N 秒导出一帧': 'Export one frame every N seconds',
        '最多导出帧数': 'Maximum number of frames',
        '原尺寸': 'Original size',
        '限制宽度（px）': 'Limit width (px)',
        '开始截帧': 'Start extracting',
        '请先选择视频': 'Choose a video first',
        '未安装 FFmpeg': 'FFmpeg is not installed',
        '宽度必须是正整数（留空 = 原尺寸）': 'Width must be a positive integer (leave blank for original size)',
        '宽度需在 16–8192 之间（留空 = 原尺寸）': 'Width must be between 16 and 8192 (leave blank for original size)',
        '✗ 打开目录选择框失败：{e}': '✗ Failed to open the directory picker: {e}',
        '打开目录选择框失败': 'Failed to open the directory picker',
        '处理中…': 'Processing…',
        '✓ 已导出：{first}': '✓ Exported: {first}',
        '✓ 帧序列 {count} 张已导出到 {outDir}': '✓ Frame sequence ({count} frames) exported to {outDir}',
        '（另有 {n} 张上次导出的同名帧被覆盖）': ' ({n} frames from the previous export were overwritten)',
        '截帧完成': 'Frame extraction complete',
        '参数': 'Parameters',
        '模式': 'Mode',
        '时间点': 'Timestamp',
        '间隔（秒）': 'Interval (s)',
        '最多': 'Max',
        '宽度': 'Width',
        '检测到 TypeScript 源代码（.ts），不是视频，已忽略': 'TypeScript source file (.ts) detected — not a video, ignored',
    });
})((typeof window !== 'undefined' ? window : globalThis));
