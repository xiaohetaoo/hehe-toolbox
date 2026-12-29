/* 工具页文案「audiocut」域：由 js/tools/i18n.js 在英文模式打开对应工具时按需加载。
 * 中文原文 → 英文；中文模式直接返回调用点字面量，不会加载本文件。 */
(function (root) {
    'use strict';
    root.ToolI18n.define('audiocut', {
        '拖入或选择音频文件（可多选则取第一个）': 'Drop or choose an audio file (if several, the first is used)',
        '还没有选择音频': 'No audio selected yet',
        '剪辑参数': 'Trim settings',
        '起点（秒）': 'Start (s)',
        '从音频第几秒开始截取（0=从头）': 'Start point in seconds (0 = beginning)',
        '时长（秒）': 'Length (s)',
        '从起点开始截取的时长': 'How long to keep from the start point',
        '时长必须是非负数字（留空 = 到结尾）': 'Length must be a non-negative number (blank = to the end)',
        '淡入时长必须是非负数字（秒）': 'Fade-in length must be a non-negative number of seconds',
        '淡出时长必须是非负数字（秒）': 'Fade-out length must be a non-negative number of seconds',
        '音量增益必须在 -96 ~ 60 dB 之间': 'Gain must be between -96 and 60 dB',
        '格式': 'Format',
        '保持原格式': 'Keep original format',
        '淡入': 'Fade in',
        '淡出': 'Fade out',
        '淡入秒数（0=关闭）': 'Fade-in seconds (0 = off)',
        '淡出秒数（0=关闭）': 'Fade-out seconds (0 = off)',
        '音量增益（dB，0=不变，负值降低）': 'Gain in dB (0 = unchanged, negative lowers)',
        '增益dB': 'Gain dB',
        '开始剪辑': 'Start cutting',
        '处理中…': 'Working…',
        '剪辑完成': 'Cut finished',
        '请先选择音频': 'Choose an audio file first',
        '未安装 FFmpeg': 'FFmpeg not installed',
        '已离开页面，本次剪辑结果不再写回': 'Left the page; this result will not be written back',
        '✓ 已输出：{p}（{s}）': '✓ Saved: {p} ({s})',
        '秒数': 'Seconds',
        '音频': 'Audio',
    });
})((typeof window !== 'undefined' ? window : globalThis));
