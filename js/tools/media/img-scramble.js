/* 模块：多媒体处理 —— img-scramble（图片混淆 / 解混淆）
 *
 * 【这个工具做什么，以及它不是什么】
 * 把图片的像素按一个可逆的置换打乱，让图看起来是一团噪声；
 * 用同样的密钥可以还原。用途是"不想让人随手看到"，例如：
 *   · 截图里有工号/聊天内容，发给别人前先糊掉
 *   · 给孩子看的作业答案图
 *
 * 【必须在界面上说清：视觉混淆 ≠ 加密】
 * 这不是加密。密钥只决定置换顺序，图片的**像素统计特征仍然保留**
 * （直方图几乎不变），有心的攻击者可以用统计方法恢复大致轮廓，
 * 更不用说知道算法的人直接穷举短密钥。
 * 真需要保密请用「文件加密解密」（AES-256）把整个文件加密。
 * 这条说明必须显眼，否则用户会误以为这是安全功能 —— 那是危险的产品设计。
 */
(function () {
    const Channels = window.Channels; // IPC 通道名常量（见 lib/channels.js）
    const { register } = window.Registry;
    const { div, btn, toast, filePicker, progressEl, icon, guard } = window.ui;
    const { invoke } = window.api;
    const MOD = 'media';
    const { isImgPath, IMG_FILTER, loadImg } = window.MediaShared;
    /* 由密钥派生一个确定的伪随机序列（mulberry32）。
     * 【为什么不用 Math.random】它无法复现 —— 混淆后没法还原等于毁图。
     * 【为什么不用加密级 PRNG】这里的目的不是抗攻击（见文件头的说明），
     * 而是"打乱得足够均匀且可复现"。用短小可读的实现反而便于审查。 */
    function makeRng(seed) {
        let a = seed >>> 0;
        return function () {
            a |= 0;
            a = (a + 0x6D2B79F5) | 0;
            let t = Math.imul(a ^ (a >>> 15), 1 | a);
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    }
    /* 把密钥字符串折成一个 32 位种子。空密钥直接拒绝（否则"没密码也能还原"）。 */
    function seedOf(key) {
        let h = 2166136261 >>> 0;
        const s = String(key || '');
        for (let i = 0; i < s.length; i++) {
            h ^= s.charCodeAt(i);
            h = Math.imul(h, 16777619);
        }
        return h >>> 0;
    }
    /* 对像素做可逆置换。
     * 做法：把总像素数 n 当作序列，用 Fisher-Yates 洗出一张置换表，
     * 混淆时按表搬运；解混淆时反向搬运。
     *
     * 【为什么要整份置换表而不是"每次算下一个位置"】
     * Fisher-Yates 是顺序依赖的（第 i 步依赖前面所有交换），
     * 正向和反向必须用同一张表才能对上。存表会占 4n 字节，
     * 对 4000×3000 的图约 48MB —— 可以接受，而且比"重新生成时必须
     * 严格回放同样的随机序列"更不容易出错。
     *
     * 【大图保护】超过 MAX_PIXELS 直接拒绝，避免浏览器标签直接崩掉。 */
    /* 像素计数不用 1024 进位（那是字节的写法）：写成 16*1024*1024 实际是
     * 16,777,216 像素，而下面的提示文案按 /1048576 换算会显示“16 百万像素”，
     * 既和注释里的“1600 万像素”对不上，也不是中文里的说法。统一按十进制写。 */
    const MAX_PIXELS = 16 * 1000 * 1000; // 1600 万像素（约 4000×4000）
    function buildPermutation(n, seed) {
        const rng = makeRng(seed);
        const perm = new Uint32Array(n);
        for (let i = 0; i < n; i++)
            perm[i] = i;
        for (let i = n - 1; i > 0; i--) {
            const j = Math.floor(rng() * (i + 1));
            const tmp = perm[i];
            perm[i] = perm[j];
            perm[j] = tmp;
        }
        return perm;
    }
    /* 混淆：dst[i] = src[perm[i]]
     * 解混淆：dst[perm[i]] = src[i]（同样一张表，反过来放） */
    function permute(imageData, perm, inverse) {
        const src = imageData.data;
        const n = perm.length;
        const dst = new Uint8ClampedArray(src.length);
        for (let i = 0; i < n; i++) {
            const si = i * 4;
            const di = (inverse ? perm[i] : i) * 4;
            if (inverse) {
                dst[di] = src[si];
                dst[di + 1] = src[si + 1];
                dst[di + 2] = src[si + 2];
                dst[di + 3] = src[si + 3];
            }
            else {
                const s = perm[i] * 4;
                dst[si] = src[s];
                dst[si + 1] = src[s + 1];
                dst[si + 2] = src[s + 2];
                dst[si + 3] = src[s + 3];
            }
        }
        imageData.data.set(dst);
        return imageData;
    }
    const T = (zh, vars) => (typeof TT === 'function' ? TT('imgscramble', zh, vars) : zh);
    register({ i18n: true,
        id: 'img-scramble', name: '图片混淆', nameEn: 'Image Scramble', module: MOD, icon: 'crop',
        desc: '用密钥把图片像素打乱/还原，防止随手查看（注意：视觉混淆不是加密）', descEn: 'Shuffle pixels with a key to keep casual eyes away (visual only, not encryption)',
        keywords: ['混淆', '还原', '打乱', '图片', 'scramble', '遮挡'],
        render(page) {
            /* 【per-run 序号】批量混淆是逐张 canvas 处理 + 写盘（可能几分钟），
             * 切页后不应继续写文件，也不应 toast 到新页面。 */
            let scrambleRunSeq = 0;
            /* 【页面生命周期】交给 lib/page-lifecycle 统一调度。
             * 模块没加载时退回下面的原始注册，行为与迁移前完全一致。 */
            const lcimg_scramble = window.PageLifecycle
                ? window.PageLifecycle.create('img-scramble', {
                    onLeave() {
                        scrambleRunSeq++;
                        /* 旧轮可能在 loadImg/processOne 里卡住；马上把按钮/进度/选择器复位，
                         * 否则复用回来先看到一个锁死的页面。旧轮 finally 会因序号过期不再碰。 */
                        try {
                            stopBtn.disabled = true;
                            prog.hide();
                            picker.setLocked(false);
                        }
                        catch (e) { }
                    },
                })
                : null;
            if (lcimg_scramble) {
                window.App.onCleanup(() => lcimg_scramble.leave());
            }
            else {
                /* 退回原实现 */
                window.App.onCleanup(() => {
                    scrambleRunSeq++;
                    /* 旧轮可能在 loadImg/processOne 里卡住；马上把按钮/进度/选择器复位，
                     * 否则复用回来先看到一个锁死的页面。旧轮 finally 会因序号过期不再碰。 */
                    try {
                        stopBtn.disabled = true;
                        prog.hide();
                        picker.setLocked(false);
                    }
                    catch (e) { }
                });
            }
            ;
            const picker = filePicker({
                text: T('拖入或选择要处理的图片（可多选）'),
                filters: [IMG_FILTER],
                filter: (p) => isImgPath(p),
                multiple: true,
            });
            const keyIn = h('input', { class: 'input input-sm', placeholder: T('密钥（还原时必须一模一样）'), style: { width: '260px' } });
            const modeSel = h('select', { class: 'select input-sm' }, h('option', { value: 'scramble' }, T('混淆（打乱）')), h('option', { value: 'restore' }, T('还原')));
            const prog = progressEl();
            prog.hide();
            const preview = div('');
            preview.style.marginTop = '10px';
            /* 显眼的风险说明。用 warn 色而不是普通提示：
             * 这个工具最危险的误用是"以为它是加密"。 */
            const warning = div('danger-banner');
            warning.style.marginTop = '12px';
            warning.appendChild(div('danger-banner-title', icon('alert'), T('视觉混淆不是加密')));
            warning.appendChild(div('danger-banner-text', T('混淆只打乱像素位置，图片的统计特征仍在，有意的攻击者可以恢复大致轮廓。')
                + T('真需要保密请用「文件加密解密」（AES-256）把整个文件加密。')));
            /* 【开始处理必须防重入】
             * run() 里先弹「选输出目录」的模态框，再逐张解码写盘（几百张要几分钟）。
             * 原来「开始处理」全程可点：模态框关掉后即可再点一次，两趟各自持有
             * 自己的 files/outDir，第二轮 ++scrambleRunSeq 会把第一轮作废，
             * 但第一轮已经写过的那几张已经落盘 —— 输出目录里出现同名序号文件，
             * 用户看到「处理了 N 张」却数出更多文件。用统一的 guard 收口：
             * 并发直接挡掉，按钮在整条流程期间禁用，任何出口都会复位。 */
            let runBtn = null;
            const run = guard(runOnce, {
                before: () => { if (runBtn)
                    runBtn.disabled = true; },
                after: () => { if (runBtn)
                    runBtn.disabled = false; },
            });
            runBtn = btn(T('开始处理'), 'btn-primary', run, 'crop');
            /* 【停止按钮必须与其它批量页一致】
             * R17 给 img-batch / img-watermark / batch-ocr / img-dedup 都加了停止，
             * 但本页只加了 token（离开页面才中断）—— 用户处理几百张图时想中途停下，
             * 除了切走页面没有别的办法，而切走会丢掉所有结果。
             * 这里补显式停止：递增 token 让在跑的循环作废（与 cleanup 同一手段），
             * 已处理完的文件保留在磁盘上。本页没有独立状态行，停止结论写进进度条区域。 */
            const stopBtn = btn(T('停止'), 'btn-danger-plain', () => {
                scrambleRunSeq++;
                stopBtn.disabled = true;
                /* 停止会让旧轮 finally 因序号过期跳过复位；这里必须自己解锁选择器并隐藏进度，否则页面卡死。 */
                try {
                    prog.set(0);
                    prog.hide();
                    picker.setLocked(false);
                }
                catch (e) { }
                toast(T('已停止：已处理的结果已保留在输出目录'), 'info', 4000);
            }, 'square');
            stopBtn.disabled = true;
            /* 【一张图只解码一次】
             * 原实现里 run() 先 await loadImg(files[i]) 取尺寸算置换表，
             * 紧接着 processOne() 内部又 await loadImg(path) 一次 ——
             * 同一张图被解码两遍。这不是"性能小瑕疵"那么轻：
             *   · loadImg 走 fs:read-file-b64，把整张图的 base64 过一次 IPC，
             *     再交给 Chromium 解码；一张 4000×3000 的照片，多出来的是
             *     几十 MB 的跨进程拷贝 + 一次完整解码；
             *   · 500 张图的批量任务里等于白跑一整轮 IO 和解码，而进度条已经在动，
             *     用户感受到的是"比同类工具慢一倍"，却看不出慢在哪。
             * 现在把已解码的 img 直接传进来，只解码一次。 */
            async function processOne(path, img, perm, inverse, outDir, token) {
                const w = img.naturalWidth, h0 = img.naturalHeight;
                /* 面积没超也可能单边超 32767（例如 50000×1），canvas 仍会失败。 */
                if (w > 32767 || h0 > 32767 || w * h0 > MAX_PIXELS)
                    throw new Error(T('图片过大（单边上限 32767 像素 / 超过 1600 万像素），请先压缩'));
                const canvas = document.createElement('canvas');
                canvas.width = w;
                canvas.height = h0;
                const ctx = window.Canvas2d.get(canvas);
                ctx.drawImage(img, 0, 0);
                const id = ctx.getImageData(0, 0, w, h0);
                permute(id, perm, inverse);
                ctx.putImageData(id, 0, 0);
                const dataUrl = canvas.toDataURL('image/png');
                const rawName = path.split(/[\\/]/).pop();
                const dot = rawName.lastIndexOf('.');
                const stem = dot > 0 ? rawName.slice(0, dot) : rawName;
                const outName = stem + (inverse ? '_restored' : '_scrambled') + '.png';
                const outPath = await invoke(Channels.CHANNELS.FS.UNIQUE_PATH, outDir.replace(/[\\/]$/, '') + '/' + outName);
                if (token !== scrambleRunSeq)
                    return '';
                await invoke(Channels.CHANNELS.FS.WRITE_FILE_B64, outPath, dataUrl.split(',')[1]);
                return dataUrl;
            }
            async function chooseScrambleDir(runToken) {
                try {
                    const dir = await invoke(Channels.CHANNELS.DIALOG.OPEN, { properties: ['openDirectory'] });
                    return { ok: true, dir };
                }
                catch (e) {
                    /* guard 只保证按钮复位，不会替调用方吞异常；对话框 IPC 失败
                     * 若不接，用户只会看到按钮闪一下，控制台留一条未捕获拒绝。 */
                    if (runToken === scrambleRunSeq)
                        toast(T('打开目录选择框失败：') + window.api.errText(e), 'error');
                    return { ok: false };
                }
            }
            async function scrambleBatch(files, inverse, outDir, seed, runToken) {
                let ok = 0;
                const errs = [];
                /* 【置换表按「尺寸 + 密钥」缓存】
                 * 置换表只取决于像素数 n 与密钥种子，同一批图里尺寸相同的图
                 * （手机截图、同一相机连拍）表完全相同。原实现每张图都
                 * buildPermutation 一次：4000×3000 是 1200 万项 Uint32Array ≈ 48MB，
                 * 500 张就是 500 次 48MB 分配 —— GC 压力直接体现为批处理越来越慢、
                 * 中途掉帧，任务管理器里内存锯齿状飙升。
                 * 只缓存最近一张的表：再多存没意义（尺寸通常只有一两种，而表本身很占内存）。 */
                let permCache = { n: 0, seed: -1, perm: null };
                for (let i = 0; i < files.length; i++) {
                    if (runToken !== scrambleRunSeq)
                        return { stale: true, ok, errs }; // 页面已离开，停止写盘
                    prog.set((i + 1) / files.length * 100);
                    try {
                        const img = await loadImg(files[i]);
                        const n = img.naturalWidth * img.naturalHeight;
                        if (img.naturalWidth > 32767 || img.naturalHeight > 32767 || n > MAX_PIXELS)
                            throw new Error(T('图片过大（单边上限 32767 像素 / 超过 1600 万像素）'));
                        // 同一密钥 + 同一尺寸 → 表相同，才能还原（缓存不改变这个前提）
                        let perm = (permCache.n === n && permCache.seed === seed) ? permCache.perm : null;
                        if (!perm) {
                            perm = buildPermutation(n, seed);
                            permCache = { n, seed, perm };
                        }
                        const dataUrl = await processOne(files[i], img, perm, inverse, outDir, runToken);
                        /* processOne 内部会写盘/编码，期间切页时不能把旧预览写回复用页面。 */
                        if (runToken !== scrambleRunSeq)
                            return { stale: true, ok, errs };
                        ok++;
                        if (i === 0) {
                            preview.innerHTML = '';
                            preview.appendChild(h('img', { src: dataUrl, style: { maxWidth: '100%', maxHeight: '240px', borderRadius: '8px', border: '1px solid var(--border)' } }));
                        }
                    }
                    catch (e) {
                        errs.push(files[i].split(/[\\/]/).pop() + '：' + window.api.errText(e));
                    }
                }
                return { stale: false, ok, errs };
            }
            async function runOnce() {
                /* 【必须用 picker.paths，picker 上没有 files() 这个方法】
                 * 原来写的是 `picker.files()` —— 而 filePicker() 返回的 api 只有
                 * paths / count / add / clear / setLocked / move / sortBy / list / el / dz
                 * 这几个成员（见 js/ui.js 的 filePicker 尾部）。调用一个不存在的方法
                 * 会当场抛 `TypeError: picker.files is not a function`，
                 * 而这个异常发生在**函数体的第一行**：勾好图、填好密钥、选好输出目录，
                 * 点「开始处理」永远没有任何反应（连 toast 都没有，因为抛错早于所有分支）。
                 * 也就是说这个工具从写下来起就是 100% 不可用的。
                 *
                 * 【为什么测试没抓到】test-img-scramble 只验算法可逆性与两句文案，
                 * 全项目另外 88 处调用都写的是 picker.paths —— 只有这一处写错，
                 * 而 IIFE 包裹 + 无导出让"点一下"成为唯一能暴露它的方式。
                 * 已在 test-img-scramble 里补了断言（锁的是"必须叫 paths"）。 */
                const files = picker.paths.slice();
                if (!files.length)
                    return toast(T('请先添加图片'), 'warn');
                const key = keyIn.value;
                if (!key)
                    return toast(T('请填写密钥'), 'warn');
                const inverse = modeSel.value === 'restore';
                /* 【序号必须选对话框之前领】
                 * 原来 ++scrambleRunSeq 写在 OPEN 对话框返回之后。用户在「选输出目录」
                 * 的框里停留时切走页面：cleanup 已把序号加过一次，这里再 ++ 得到的是
                 * **新的**当前序号 —— 于是下面的 runToken === scrambleRunSeq 判断永远成立，
                 * 任务在已经离开的页面上继续解码写盘，直到整批结束。
                 * 先领序号、对话框回来后再比对，才真正是"离开即作废"。 */
                const runToken = ++scrambleRunSeq;
                const chosen = await chooseScrambleDir(runToken);
                if (!chosen.ok)
                    return;
                const outDir = chosen.dir;
                if (runToken !== scrambleRunSeq)
                    return; // 选目录期间离开了页面
                if (!outDir || !outDir[0])
                    return;
                stopBtn.disabled = false;
                prog.show();
                picker.setLocked(true);
                const seed = seedOf(key);
                try {
                    const result = await scrambleBatch(files, inverse, outDir[0], seed, runToken);
                    if (result.stale)
                        return; // 页面已离开，不 toast
                    if (result.ok)
                        toast(T('完成 ') + result.ok + T(' 张，输出：') + outDir[0], 'success');
                    if (result.errs.length)
                        toast(T('失败 ') + result.errs.length + T(' 张：') + result.errs.slice(0, 3).join('；'), 'error', 6000);
                }
                finally {
                    /* 只复位自己这一轮：旧轮不能在复用页面里关掉新一轮的停止按钮/进度。 */
                    if (runToken === scrambleRunSeq) {
                        stopBtn.disabled = true;
                        prog.hide();
                        /* 【必须解锁列表】picker.setLocked(true) 之后文件增删全被 ui.js 的
                         * 守卫拦住（见 fileList 的 locked 分支）。只 prog.hide() 不解锁的话，
                         * 一次异常（解码失败、磁盘满、图片过大）就让用户卡在
                         * 「加不了文件、也删不掉列表」的页面上，只能切页重开。
                         * 与 img-batch / target-size 的 finally 保持同一形态。 */
                        try {
                            picker.setLocked(false);
                        }
                        catch (e) { }
                    }
                }
            }
            page.appendChild(div('card', div('card-title', T('选择图片')), picker.el));
            page.appendChild(div('card', div('card-title', T('处理选项')), div('form-row', h('span', { class: 'form-label' }, T('模式')), modeSel), div('form-row', h('span', { class: 'form-label' }, T('密钥')), keyIn, h('span', { class: 'field-hint' }, T('同一张图必须用同一密钥才能还原'))), warning, div('form-row', runBtn, ' ', stopBtn, prog.el)));
            page.appendChild(div('card', div('card-title', T('预览')), preview));
        }
    });
})();
