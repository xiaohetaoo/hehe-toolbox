"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.JOB_PREFIXES = void 0;
exports.belongsTo = belongsTo;
exports.claimJobId = claimJobId;
exports.acceptsEvent = acceptsEvent;
exports.labelFor = labelFor;
exports.JOB_PREFIXES = {
    scan: '磁盘空间分析',
    dirscan: '目录逐层统计',
    env: '开发环境下载',
    empty: '空目录清理',
    dedupe: '重复文件查找',
    job: '哈希计算',
    split: '文件分割',
    merge: '分片合并',
    crypt: '文件加解密',
    exec: '进程流式输出',
    scanp: '端口扫描',
    speed: '网速测试',
    dl: '文件下载（FFmpeg 安装包）',
    dlg: '文件下载（通用下载器）',
    avc: '音视频格式转换',
    prs: '视频压制',
    vtr: '视频裁剪',
    tgt: '目标体积压缩',
    qs: '全局文件快扫',
    cs: '文件内容搜索',
    tts: '文本朗读导出',
    bak: '定时备份',
    usn: 'NTFS 索引扫描',
    lanscan: '局域网设备扫描',
    dirmv: '目录搬家',
};
function belongsTo(id, prefix) {
    if (typeof id !== 'string' || !id)
        return false;
    if (typeof prefix !== 'string' || !prefix)
        return false;
    return new RegExp('^' + prefix + '\\d+$').test(id);
}
function claimJobId({ current, incoming, prefix }) {
    if (current) {
        return { id: current, claimed: false, belongs: incoming === current };
    }
    if (!belongsTo(incoming, prefix)) {
        return { id: null, claimed: false, belongs: false };
    }
    return { id: incoming, claimed: true, belongs: true };
}
function acceptsEvent({ current, incoming, prefix }) {
    if (current)
        return incoming === current;
    return belongsTo(incoming, prefix);
}
function labelFor(id) {
    const s = String(id || '');
    const m = /^([a-z]+)/i.exec(s);
    return (m && exports.JOB_PREFIXES[m[1].toLowerCase()]) || '';
}
