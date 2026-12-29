/* 工具页文案「avinfo」域：由 js/tools/i18n.js 在英文模式打开对应工具时按需加载。
 * 中文原文 → 英文；中文模式直接返回调用点字面量，不会加载本文件。 */
(function (root) {
    'use strict';
    root.ToolI18n.define('avinfo', {
        '已离开页面，读取已中断': 'Left the page; reading was cancelled',
        '读取媒体信息…': 'Reading media info…',
        '无法检测 FFmpeg 状态：': 'Could not check FFmpeg status: ',
        '容器信息': 'Container',
        '文件': 'File',
        '大小': 'Size',
        '时长': 'Duration',
        '总码率': 'Overall bitrate',
        '封装格式': 'Container format',
        '类型': 'Type',
        '视频': 'Video',
        '编码': 'Codec',
        '规格': 'Resolution',
        '码率': 'Bitrate',
        '需要 FFmpeg 引擎': 'FFmpeg engine required',
        '音视频信息查看依赖 ffprobe。点击下方按钮前往安装（只需一次）。': 'Media Info needs ffprobe. Click the button below to install it (one time only).',
        '前往 FFmpeg 环境安装': 'Go to FFmpeg setup',
        '拖入音视频文件查看信息': 'Drop a media file to inspect it',
        '还没有选择文件': 'No file selected yet',
        /* 第十七轮补：单位与流信息卡标题此前是裸中文 / 模板字符串 */
        ' 秒': ' s',
        '音频': 'Audio',
        ' 声道': ' channels',
        '流信息（{n} 条）': 'Streams ({n})',
    });
})((typeof window !== 'undefined' ? window : globalThis));
