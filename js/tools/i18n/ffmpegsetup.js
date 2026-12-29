/* 工具页文案「ffmpegsetup」域：由 js/tools/i18n.js 在英文模式打开对应工具时按需加载。
 * 中文原文 → 英文；中文模式直接返回调用点字面量，不会加载本文件。 */
(function (root) {
    'use strict';
    root.ToolI18n.define('ffmpegsetup', {
        '检测 FFmpeg…': 'Detecting FFmpeg…',
        '未找到（转换功能需要）': 'Not found (needed for conversion)',
        '✓ 已就绪': '✓ Ready',
        '安装 FFmpeg': 'Install FFmpeg',
        '一键下载安装': 'Download and install',
        '下载源': 'Download source',
        'npmmirror 国内镜像（推荐，约 59MB，含 ffprobe）': 'npmmirror mirror (recommended, ~59 MB, includes ffprobe)',
        'gyan.dev 官方 9.0.2 整合包（约 109MB）': 'gyan.dev official 9.0.2 build (~109 MB)',
        'BtbN 固定构建（约 196MB）': 'BtbN pinned build (~196 MB)',
        '下载完成，正在解压…': 'Download finished, extracting…',
        '下载中 {a} / {b} MB（{c}%）': 'Downloading {a} / {b} MB ({c}%)',
        '手动导入 ffmpeg.exe': 'Import ffmpeg.exe manually',
        '也可以从 ffmpeg.org 下载后手动导入。': 'You can also download it from ffmpeg.org and import it manually.',
        '安装位置：用户数据目录 bin 文件夹；也可手动导入。转 GIF / H.265 等完整功能由同一引擎提供。': 'Installs into the bin folder under user data; manual import also works. Advanced features like GIF and H.265 use the same engine.',
        '已导入：': 'Imported: ',
        '✓ 安装完成：': '✓ Installed: ',
        'FFmpeg 安装完成': 'FFmpeg installed',
        '移除': 'Remove',
        '移除 FFmpeg': 'Remove FFmpeg',
        '移除内置 FFmpeg': 'Remove bundled FFmpeg',
        '已移除': 'Removed',
        '移除失败': 'Remove failed',
        '将删除内置下载的 ffmpeg/ffprobe，确定？': 'This deletes the downloaded ffmpeg/ffprobe. Continue?',
        '尚未检测到 FFmpeg。安装后即可使用「音视频信息查看」「音视频格式转换」工具；': 'FFmpeg was not found. Install it to use Media Info and Media Convert; ',
        '桌面端可用': 'Available on desktop',
        '状态': 'Status',
        '版本': 'Version',
        '当前状态': 'Status',
    });
})((typeof window !== 'undefined' ? window : globalThis));
