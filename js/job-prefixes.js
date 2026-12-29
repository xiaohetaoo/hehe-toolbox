/* 后台任务 id 前缀表（渲染层版本，TypeScript 源）。 */
(function () {
    'use strict';
    const w = Object(window);
    const JOB_PREFIXES = {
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
        dirmv: '目录搬家'
    };
    function belongsTo(id, prefix) {
        if (typeof id !== 'string' || !id)
            return false;
        if (typeof prefix !== 'string' || !prefix)
            return false;
        return new RegExp('^' + prefix + '\\d+$').test(id);
    }
    function accepts(current, incoming, prefix) {
        if (current)
            return incoming === current;
        return belongsTo(incoming, prefix);
    }
    const retiredIds = new Set();
    function retire(id) {
        if (typeof id !== 'string' || !id)
            return;
        retiredIds.add(id);
        if (retiredIds.size > 200) {
            const first = retiredIds.values().next().value;
            if (first !== undefined)
                retiredIds.delete(first);
        }
    }
    function subscribe(prefix, handler, opts) {
        const loose = !!(opts && opts.mode === 'loose');
        let claimedId = null;
        const matches = (id) => {
            if (typeof id !== 'string' || !id)
                return false;
            if (typeof prefix !== 'string' || !prefix)
                return false;
            return loose ? id.startsWith(prefix) : belongsTo(id, prefix);
        };
        if (opts && typeof opts.claimId === 'string' && matches(opts.claimId))
            claimedId = opts.claimId;
        const unsub = w.api.on('job:stream', (d) => {
            if (!d || !d.id)
                return;
            if (retiredIds.has(d.id) && !(opts && opts.claimId === d.id))
                return;
            if (opts && typeof opts.filter === 'function' && !opts.filter(d))
                return;
            if (claimedId) {
                if (d.id !== claimedId && !d.id.startsWith(claimedId + '.'))
                    return;
                claimedId = d.id;
            }
            else {
                if (!matches(d.id))
                    return;
                claimedId = d.id;
            }
            try {
                handler(d, claimedId);
            }
            catch (e) { /* 单条事件解析失败不能拖垮订阅 */ }
        });
        const off = (unsubOpts) => {
            if (!unsubOpts || unsubOpts.retire !== false)
                retire(claimedId);
            try {
                unsub();
            }
            catch (e) { }
        };
        if (opts && opts.onCleanup && w.App && typeof w.App.onCleanup === 'function') {
            w.App.onCleanup(off);
        }
        return off;
    }
    w.JobPrefix = { JOB_PREFIXES, belongsTo, accepts, subscribe };
})();
