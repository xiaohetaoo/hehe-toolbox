/* 多媒体工具的共享助手（原 media.js 顶部那一段，逐字搬来）。
 *
 * 【为什么必须最先加载】这些助手被多个 media 工具文件同时使用，而它们都是
 * 普通 <script>（共享全局作用域，不是 ES module）。index.html 里必须把
 * js/tools/media/shared.js 排在所有 js/tools/media/*.js **之前**，
 * 否则工具文件在定义 IIFE 那一刻解构 window.MediaShared 会拿到 undefined，
 * 表现为「打开工具页就报 loadImg is not a function」。
 * 这条顺序由 scripts/test-media-split.js 守着。
 */
(function () {
    const Channels = window.Channels; // IPC 通道名常量（见 lib/channels.js）
    'use strict';
    const { invoke } = window.api;
    /* 图片类工具的通用筛选：拖进来的非图片直接挡掉，而不是收下后处理时报错 */
    const IMG_EXT = ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'gif'];
    const isImgPath = (p) => IMG_EXT.includes(String(p).split('.').pop().toLowerCase());
    const IMG_FILTER = { name: '图片', extensions: IMG_EXT };
    function imgDataUrl(path, b64) {
        const ext = String(path).split('.').pop().toLowerCase();
        const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg'
            : ext === 'webp' ? 'image/webp'
                : ext === 'bmp' ? 'image/bmp'
                    : ext === 'gif' ? 'image/gif' : 'image/png';
        return 'data:' + mime + ';base64,' + b64;
    }
    function loadImg(path, blob) {
        /* 【不要用 async 作 Promise executor】async executor 抛出的异常不会 reject
         * 外层 Promise，只会变成一个没人接的 rejection；调用方会永远等下去。
         * 这里所有异步分支都显式 reject。 */
        return new Promise((resolve, reject) => {
            const img = new Image();
            /* blob 的 objectURL 在加载完成/失败后立即释放：
             * 图片解码后数据已在 img 元素里，URL 再活着只是让 Blob 无法回收。
             * 高频工具（压缩/水印）一次拖几十张图，不释放就是几十个悬空 blob。 */
            let url = null;
            const done = () => { if (url) {
                URL.revokeObjectURL(url);
                url = null;
            } };
            img.onload = () => { done(); resolve(img); };
            img.onerror = () => { done(); reject(new Error(window.i18n && typeof window.i18n.t === 'function' ? window.i18n.t('图片无法解码') : '图片无法解码')); };
            if (blob) {
                try {
                    url = URL.createObjectURL(blob);
                    img.src = url;
                }
                catch (e) {
                    done();
                    reject(e);
                }
                return;
            }
            invoke(Channels.CHANNELS.FS.READ_FILE_B64, path)
                .then((r) => { img.src = imgDataUrl(path, r.b64); })
                .catch((e) => { done(); reject(e); });
        });
    }
    /* 判断两个路径是否指向同一个文件。
     * 不能只做字符串归一化：用户会把输出目录填成 "D:\pics\sub\.." 这种形式，
     * 字符串层面和 "D:\pics\a.jpg" 不同，但解析后是同一个文件，
     * 于是自我覆盖保护不触发、原图被压缩结果盖掉。
     * 渲染进程没有 path 模块，这里自己实现一段 resolve：
     *   统一分隔符 -> 折叠 . 与 .. -> 盘符归一 -> 小写比较（Windows 不区分大小写）。 */
    function normAbs(p) {
        let s = String(p || '').replace(/[\\/]+/g, '/');
        const drive = (s.match(/^([a-zA-Z]:)/) || [])[1] || '';
        let rest = drive ? s.slice(drive.length) : s;
        const abs = rest.startsWith('/');
        const out = [];
        for (const seg of rest.split('/')) {
            if (!seg || seg === '.')
                continue;
            if (seg === '..') {
                if (out.length)
                    out.pop();
                continue;
            }
            out.push(seg);
        }
        const joined = (drive || (abs ? '' : '')) + '/' + out.join('/');
        return joined.replace(/\/+$/, '').toLowerCase();
    }
    function samePath(a, b) {
        try {
            return normAbs(a) === normAbs(b);
        }
        catch (e) {
            return false;
        }
    }
    function pickPaths(multi = true) {
        return invoke(Channels.CHANNELS.DIALOG.OPEN, { properties: multi ? ['openFile', 'multiSelections'] : ['openFile'], filters: [{ name: '图片', extensions: ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'gif'] }] });
    }
    /* samePath / pickPaths 暂无调用方，但作为共享工具能力一并导出，避免成为未使用函数。 */
    window.MediaShared = { IMG_EXT, isImgPath, IMG_FILTER, loadImg, imgDataUrl, samePath, pickPaths };
})();
