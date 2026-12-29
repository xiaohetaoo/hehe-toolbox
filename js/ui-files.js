(function () {
    'use strict';
    function createFiles(deps) {
        const { Channels, TT, TV, div, fmtBytes, h, iconLg, invoke, modal, toast } = deps;
        /* ---------- 拖拽区 ---------- */
        /* 【拖入文件夹时必须递归展开】
         * 用户把「下载」文件夹拖到图片压缩上，期望是「处理里面所有图片」。
         * 但 dataTransfer.files 对目录只给出**目录本身**的路径，
         * 原样传给工具的话：fs:stat 拿到 isDir:true，然后按文件去读 → 报错。
         * 用户看到的是「压缩失败」，而不是「不支持文件夹」——像软件坏了。
         *
         * 这里的取舍：
         *   · 只展开一层还是全递归？→ **全递归**。用户拖目录的意图就是"里面的东西"，
         *     只展开一层会让「我拖了整个截图文件夹却只处理了顶层」更困惑。
         *   · 递归深度/数量设上限，避免误拖 C:\ 时把界面卡死。
         *   · 展开失败（权限不足等）静默跳过该子项，不中断整体。
         *
         * @param {string[]} paths 拖入的原始路径
         * @returns {Promise<{files:string[], dirs:number}>} 展开后的文件列表 + 展开的目录数
         */
        /* 【两个上限都可配置】设置 → 通用 → 拖拽递归深度 / 拖拽文件数上限。
         * 用函数而不是常量：用户在设置页改完就该立刻生效，不必重启。
         * 取不到时用规格默认值（8 层 / 3000 个）—— Prefs.get 保证不返回 undefined。 */
        function expandMaxFiles() {
            const v = window.Prefs && window.Prefs.get('dragMaxFiles');
            return (typeof v === 'number' && v > 0) ? v : 3000;
        }
        function expandMaxDepth() {
            const v = window.Prefs && window.Prefs.get('dragMaxDepth');
            return (typeof v === 'number' && v > 0) ? v : 8;
        }
        /* ============ 拖拽展开 ============
         * 【必须报告"被跳过多少"，不能静默截断】
         * 原来达到 MAX_FILES / MAX_DEPTH 就 `return`，调用方只拿到 { files, dirs }。
         * 用户拖一个几千文件的目录做批量压缩/重命名，工具处理的是一个**不完整的
         * 子集**并报「完成」—— 少掉的文件没有任何提示。
         *
         * 【深度语义改成「可进入的目录层数」】
         * 原判断 `if (depth >= MAX_DEPTH) return;` 在 FS.LIST **之前**，
         * 于是位于第 MAX_DEPTH 层的目录连它自己的一级子文件都不会被收进来 ——
         * 不是"少钻一层"，而是"整个目录贡献 0 个文件"。
         * 用户把深度设成 8，直觉是"往下 8 层"，实际是"第 8 层的目录整个消失"。
         * 现在把判断移到"要递归子目录"时：边界层目录里的**文件**照常收集。 */
        async function expandDroppedPaths(paths) {
            const out = [];
            let dirs = 0;
            let hitFileCap = false;
            let hitDepth = false;
            const MAX_FILES = expandMaxFiles();
            const MAX_DEPTH = expandMaxDepth();
            async function walk(p, depth) {
                if (out.length >= MAX_FILES) {
                    hitFileCap = true;
                    return;
                }
                let st = null;
                try {
                    st = await invoke(Channels.CHANNELS.FS.STAT, p);
                }
                catch (e) {
                    return;
                }
                if (!st || !st.isDir) {
                    out.push(p);
                    return;
                }
                let items = [];
                try {
                    items = await invoke(Channels.CHANNELS.FS.LIST, p);
                }
                catch (e) {
                    return;
                }
                dirs++;
                for (const it of items || []) {
                    if (out.length >= MAX_FILES) {
                        hitFileCap = true;
                        return;
                    }
                    if (!it || !it.path || it.isLink)
                        continue;
                    if (it.isDir) {
                        /* 只在"还要继续钻进这个子目录"时判断深度上限 */
                        if (depth + 1 >= MAX_DEPTH) {
                            hitDepth = true;
                            continue;
                        }
                        await walk(it.path, depth + 1);
                    }
                    else {
                        out.push(it.path);
                    }
                }
            }
            for (const p of paths || []) {
                // 顺序展开而不是并发：一次拖 20 个目录时并发会把主进程 IO 打满
                await walk(p, 0);
            }
            return { files: out, dirs, hitFileCap, hitDepth };
        }
        /**
         * 问用户「要选文件还是选文件夹」，返回对应的 dialog properties；取消返回 null。
         *
         * Windows/Linux 的 open dialog 不能同时选文件和目录：两个一起传会被静默
         * 退化成纯目录选择器，于是 zip-tool / archive-7z / file-unlock 的
         * 「两者都能选」实际只有一半能用。系统不给双模框，就在上层先问类型。
         * 用 modal 而不是系统菜单：取消语义干净（× / Esc / 取消都 resolve(null)），
         * 键盘可达也由 modal 统一处理。
         *
         * @param {boolean} multiple 是否允许多选
         * @returns {Promise<string[]|null>} 可直接用作 properties；取消为 null
         */
        function pickFileOrFolder(multiple) {
            return new Promise((resolve) => {
                let done = false;
                const finish = (v) => { if (done)
                    return; done = true; md.close(); resolve(v); };
                const fileBtn = h('button', { class: 'btn btn-primary', onclick: () => finish(multiple ? ['openFile', 'multiSelections'] : ['openFile']) }, TT('picker.file', '选择文件'));
                const dirBtn = h('button', { class: 'btn btn-secondary', onclick: () => finish(multiple ? ['openDirectory', 'multiSelections'] : ['openDirectory']) }, TT('picker.folder', '选择文件夹'));
                const cancelBtn = h('button', { class: 'btn btn-text', onclick: () => finish(null) }, TT('dialog.cancel', '取消'));
                const md = modal({
                    title: TT('picker.title', '选择文件还是文件夹？'),
                    /* 不 resolve 的话，用户点 × 或按 Esc 会让这个 Promise 永远挂着，
                     * 于是「点击拖拽区」这条链路静默卡死。modal 的 onClose 覆盖了所有关闭方式。 */
                    onClose: () => { if (!done) {
                        done = true;
                        resolve(null);
                    } },
                    body: (b) => {
                        b.appendChild(div('field-hint', TT('picker.hint', 'Windows 的文件对话框不能同时选择文件和文件夹，请先指定一种。')));
                    },
                    foot: [cancelBtn, dirBtn, fileBtn],
                });
            });
        }
        /**
         * 展开拖入的目录后，把「触顶」这件事说清楚。
         *
         * 【为什么不返回精确的"还有多少个"】
         * 那要求把剩余整棵树遍历完 —— 而触顶时立即停止正是为了避免那种代价。
         * 用"是否触顶"这类布尔量 + 已知的部分计数，已经足够让用户知道
         * "结果不完整、该去调大上限"。
         */
        /* 【上限参数缺省时自己取，不让调用方猜】
         * 原来签名是 expandNotice(r, maxFiles, maxDepth)，两个调用点各传各的：
         *   · dropzone（工具页内）传 expandMaxFiles()/expandMaxDepth() —— 正确；
         *   · drop-open.js（全局拖拽）传的是硬编码的 0, 0 ——
         *     于是用户拖超大文件夹触顶时看到「已达到 **0** 个文件的上限」，
         *     而且「去设置调大上限」的指引对着 0 无从下手。
         * 同一个功能两条路径、一条文案对一条显示 0，根因是「上限由调用方提供」
         * 这个设计本身容易漏。改成缺省自取后，调用方传不传都正确。 */
        function expandNotice(r, maxFiles, maxDepth) {
            const capFiles = (typeof maxFiles === 'number' && maxFiles > 0) ? maxFiles : expandMaxFiles();
            const capDepth = (typeof maxDepth === 'number' && maxDepth > 0) ? maxDepth : expandMaxDepth();
            const parts = [];
            if (r && r.hitFileCap) {
                parts.push(TV('expand.fileCap', { n: capFiles }, `已达到 ${capFiles} 个文件的上限，剩余文件未加入`));
            }
            if (r && r.hitDepth) {
                parts.push(TV('expand.depthCap', { n: capDepth }, `目录层级超过 ${capDepth} 层，更深的内容未加入`));
            }
            if (!parts.length)
                return '';
            return parts.join('；') + '；' + TT('expand.footer', '可在「设置 → 工具默认值」里调大上限。');
        }
        function resolveStartDir(startDir, defaultDir) {
            if (startDir)
                return startDir;
            if (typeof defaultDir !== 'function')
                return '';
            try {
                return defaultDir() || '';
            }
            catch (e) {
                return '';
            }
        }
        function openDialogOpts(props, filters, dirStart) {
            const opts = { properties: props };
            if (filters)
                opts.filters = filters;
            if (dirStart)
                opts.defaultPath = dirStart;
            return opts;
        }
        function notifyPicked(paths, onFiles, onPicked) {
            if (!paths || !paths.length)
                return;
            if (onFiles)
                onFiles(paths);
            if (typeof onPicked === 'function') {
                try {
                    onPicked(paths);
                }
                catch (e) { /* 增强回调失败不影响导入 */ }
            }
        }
        /** @param {{ text?: string, sub?: string, multiple?: boolean, accept?: string, onFiles?: Function, pickProps?: string[], directory?: boolean, filters?: unknown, onPicked?: Function, defaultDir?: Function }} opts */
        function dropzone({ text, sub, multiple, accept, onFiles, pickProps, directory, filters, onPicked, defaultDir }) {
            if (text === undefined)
                text = TT('dropzone.default', '点击选择或拖拽文件到此处');
            if (sub === undefined)
                sub = '';
            if (multiple === undefined)
                multiple = true;
            if (directory === undefined)
                directory = false;
            const dz = div('dropzone');
            /* 键盘入口：原来只有 click，纯键盘用户无法打开文件对话框。 */
            dz.tabIndex = 0;
            dz.setAttribute('role', 'button');
            dz.setAttribute('aria-label', text);
            dz.appendChild(div('dz-icon', iconLg('upload')));
            const mainEl = div('dz-main', text);
            /* 拖拽提示会临时改写这行文字，需要能还原。
             * 用变量记住"当前应有的文案"而不是硬编码回 text：
             * dz.setMain() 会被 fileList 更新成「继续添加文件（可多选）」，
             * 拖拽结束后该还原成那个，不是最初的 text。 */
            let baseMainText = text;
            /* 拖拽文件夹时的临时提示是否正在显示。
             * 【为什么不用「文字是否等于那句提示」来判断】原来 dragleave 里写的是
             * `mainEl.textContent === '松开即可导入整个文件夹'` —— 一旦这句文案走
             * i18n（英文界面下是别的字符串），这个比较永远为假，提示语就再也
             * 还原不回来，用户拖一下文件夹后拖拽区会一直停在「松开即可导入…」。
             * 用显式标志，文案怎么翻译都不影响状态机。 */
            let dirHintShown = false;
            const setMainText = (t) => { baseMainText = t; mainEl.textContent = t; };
            dz.appendChild(mainEl);
            if (sub)
                dz.appendChild(div('dz-sub', sub));
            // 供 picker 在「已有内容」时把提示文案换成「继续添加」
            dz.setMain = (t) => setMainText(t);
            /* 【点击入口必须防重入】getFiles 是 async，中间至少要跨
             * pickFileOrFolder（双模工具的自绘二选一）与 DIALOG.OPEN 两个 await，
             * 而 dz 上原来没有任何 busy 标志。用户双击拖拽区（很常见的操作）时
             * 第二次点击在第一个 await 期间进入 → 双模工具叠出两个二选一弹窗，
             * 普通工具并发弹两个系统打开框；取消其中一个后状态还会错位。
             * 文件列表侧靠 fileList 去重兜住了数据，所以这里只判 P2，但体验上是
             * 「点了没反应 / 两个框叠着」。项目已有 ui.guard() 做同一件事，
             * 这里用局部标志即可（guard 的 finally 会复位，语义相同）。 */
            let picking = false;
            const getFiles = async (startDir) => {
                if (picking)
                    return;
                picking = true;
                try {
                    let props = pickProps || (directory ? ['openDirectory'] : (multiple ? ['openFile', 'multiSelections'] : ['openFile']));
                    /* 【Windows 上 openFile + openDirectory 不可能同时生效】
                     * Electron 官方文档（electron.d.ts 里 dialog.showOpenDialog 的 properties 说明）写得很明确：
                     *   > On Windows and Linux an open dialog can not be both a file selector
                     *   > and a directory selector, so if you set `properties` to
                     *   > `['openFile', 'openDirectory']` on these platforms,
                     *   > a directory selector will be shown.
                     * 也就是说这个组合**静默退化成纯目录选择器** —— 用户永远选不到文件。
                     * 实测确认过：界面标题是「选择文件夹」，列表里只显示文件夹，没有「文件类型」下拉框。
                     *
                     * 受影响的是三个"要能选文件、也要能选文件夹"的工具：
                     *   zip-tool / archive-7z（压缩对象可能是目录）、file-unlock（被占用的可能是文件）
                     * 它们原来写的都是这个组合，于是「拖能用、点只能用一半」。
                     *
                     * 正确做法：**问一次，然后按选择打开对应的对话框**。
                     * 这是唯一能在 Windows 上真正同时支持两者的方案 ——
                     * 系统不给我们一个双模对话框，我们就在上层分两次问。
                     * 用 modal 而不是原生对话框，是因为这一步不该阻塞主线程太久，
                     * 而且用户点「取消」时应当直接结束、不再弹第二个框。 */
                    const wantsBoth = props.includes('openFile') && props.includes('openDirectory');
                    if (wantsBoth) {
                        const pick = await pickFileOrFolder(multiple);
                        if (!pick)
                            return; // 用户取消：什么都不做
                        props = pick;
                    }
                    const dirStart = resolveStartDir(startDir, defaultDir);
                    const paths = await invoke(Channels.CHANNELS.DIALOG.OPEN, openDialogOpts(props, filters, dirStart));
                    notifyPicked(paths, onFiles, onPicked);
                }
                catch (e) {
                    toast(window.api.errText(e), 'error');
                }
                finally {
                    picking = false;
                }
            };
            dz.addEventListener('click', () => getFiles());
            dz.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    getFiles();
                }
            });
            /* 【拖入文件夹时要给不一样的反馈】
             * 原来 dragover 一律加同一个 .dragover 类。但用户拖文件夹时心里想的是
             * 「这一整个文件夹里的东西」，而拖单个文件是「就这一个」。
             * 两者的期望不同，界面却长得一样，用户无法确认「我拖对了吗」。
             *
             * 判据：dataTransfer.items 里若有 entry.isDirectory 就是目录。
             * dragover 事件里**不能**调 getAsFile()（会触发一次真实读取），
             * 但 webkitGetAsEntry() 在 dragover 阶段是安全的、只读元数据。
             * 注意这仍然只是"意图提示"——真正判定在 drop 时用 fs:stat 复核。 */
            dz.addEventListener('dragover', (e) => {
                e.preventDefault();
                e.stopPropagation();
                dz.classList.add('dragover');
                let hasDir = false;
                try {
                    const items = e.dataTransfer && e.dataTransfer.items;
                    if (items) {
                        for (const it of items) {
                            const entry = it.webkitGetAsEntry && it.webkitGetAsEntry();
                            if (entry && entry.isDirectory) {
                                hasDir = true;
                                break;
                            }
                        }
                    }
                }
                catch (err) { /* 某些环境拿不到 entry，按普通文件处理 */ }
                dz.classList.toggle('dragover-dir', hasDir);
                if (hasDir) {
                    mainEl.textContent = TT('dropzone.dirHint', '松开即可导入整个文件夹');
                    dirHintShown = true;
                    dz.classList.add('dragover-hint');
                }
            });
            dz.addEventListener('dragleave', () => {
                dz.classList.remove('dragover', 'dragover-dir');
                if (dirHintShown) {
                    dirHintShown = false;
                    dz.classList.remove('dragover-hint');
                    // 恢复原文案（展开逻辑在 drop 里也会改，这里只需还原）
                    mainEl.textContent = baseMainText;
                }
            });
            dz.addEventListener('drop', async (e) => {
                e.preventDefault();
                e.stopPropagation();
                dz.classList.remove('dragover');
                const files = [...e.dataTransfer.files];
                if (!files.length)
                    return;
                const paths = files.map((f) => window.api.getPathForFile(f)).filter(Boolean);
                if (!paths.length) {
                    onFiles([], files);
                    return;
                }
                /* 拖进来的是目录就递归展开（见 expandDroppedPaths 的说明）。
                 * 展开期间给个视觉反馈：扫几千个文件可能要几秒，
                 * 没有任何提示的话用户会以为拖拽没生效、再拖一次。
                 *
                 * 【不要用「路径里有没有点」来猜是不是目录】
                 * `My Documents`、`2024 照片` 这类目录名没有扩展名，看图似的判断会误判，
                 * 反而把正常文件名（如 `README`）当成目录去 stat。
                 * 统一走 fs:stat 问系统，问一次的成本远低于误判的代价。 */
                let hasDir = false;
                for (const p of paths) {
                    try {
                        const st = await invoke(Channels.CHANNELS.FS.STAT, p);
                        if (st && st.isDir) {
                            hasDir = true;
                            break;
                        }
                    }
                    catch (err) { }
                }
                if (hasDir) {
                    dirHintShown = false;
                    mainEl.textContent = TT('dropzone.expanding', '正在展开文件夹…');
                    dz.style.pointerEvents = 'none';
                }
                let expanded;
                try {
                    expanded = await expandDroppedPaths(paths);
                }
                finally {
                    // 还原成"应该显示的文案"，而不是拖拽前那一刻的文字
                    // （拖拽前可能正好停在提示语上）
                    mainEl.textContent = baseMainText;
                    dz.style.pointerEvents = '';
                    dz.classList.remove('dragover-dir', 'dragover-hint');
                    dirHintShown = false;
                }
                if (expanded.dirs > 0 && expanded.files.length) {
                    toast(TV('dropzone.expanded', { dirs: expanded.dirs, files: expanded.files.length }, `已从 ${expanded.dirs} 个文件夹展开 ${expanded.files.length} 个文件`), 'info', 2000);
                }
                else if (expanded.dirs > 0 && !expanded.files.length) {
                    // 拖了个空文件夹：明确说一声，否则"什么都没发生"
                    toast(TT('dropzone.emptyFolder', '文件夹里没有可处理的文件'), 'warn');
                    return;
                }
                /* 【触顶必须告知】否则用户以为整批都进来了，实际只处理了一部分。
                 * 用 warn 级别的 toast 且停留更久 —— 这条信息比"展开了 N 个"重要得多。 */
                const notice = expandNotice(expanded, expandMaxFiles(), expandMaxDepth());
                if (notice)
                    toast(notice, 'warn', 6000);
                onFiles(expanded.files);
            });
            dz.pickFrom = (dir) => getFiles(dir);
            return dz;
        }
        /* ---------- 待处理文件列表 ----------
         * 统一的「已加入的文件」清单：可见、可单删、可清空。
         *
         * 之前每个工具都是把文件名拼成一句 `已选 N 项：a、b、c…` 塞进一行
         * field-hint —— 超过 3 个就用省略号截断，用户既看不到到底选了哪几个，
         * 也没法把选错的那一个去掉，只能清空重选。这里把这件事抽成公共组件。
         *
         * 参数：
         *   onChange    条目变化后回调（增/删/清空都会触发）
         *   beforeRemove(item, index) 返回 false 或 Promise<false> 可拦截删除
         *               （例如任务运行中不允许改输入）
         *   rowStart    行首插槽 (item, i, row)：在「序号」之后、文件名之前插入
         *               自定义元素（缩略图这类）。默认的行内容照常渲染。
         *   rowEnd      行尾插槽 (item, i, row)：在文件名/体积之后、删除按钮之前
         *               追加自定义元素（状态标签、进度条、上下移按钮）。
         *   emptyText   空列表文案
         *   single      单文件模式：add() 用新文件替换旧的（而不是追加）
         *
         * 【为什么拆成 rowStart/rowEnd 而不是一个 rowRender】
         * 早期的 rowRender 是「整行交给你画」，结果凡是用了它的工具
         * （哈希、PDF、压缩包、音视频）都**丢掉了文件名列**，列表里只剩一个序号和 ×，
         * 用户根本看不出选的是哪些文件 —— 这正是这个组件本来要解决的问题。
         * 现在默认内容（序号 / 文件名 / 路径 / 体积 / ×）永远渲染，
         * 扩展只能往两头插，谁也不会不小心把文件名挤掉。
         */
        /** @param {{ onChange?: Function, beforeRemove?: Function, rowStart?: Function, rowEnd?: Function, emptyText?: string, single?: boolean }} [opts] */
        function fileList({ onChange, beforeRemove, rowStart, rowEnd, emptyText = TT('list.emptyFiles', '还没有添加文件'), single = false } = {}) {
            const items = [];
            const el = div('file-list');
            const head = h('div', { class: 'fl-head' });
            const body = h('div', { class: 'fl-body' });
            const emptyEl = div('fl-empty', emptyText);
            let locked = false;
            el.appendChild(head);
            el.appendChild(emptyEl);
            el.appendChild(body);
            const normKey = (p) => String(p || '').replace(/[\\/]+/g, '/').replace(/\/+$/, '').toLowerCase();
            function baseName(p) {
                if (window.PathText)
                    return window.PathText.basename(p);
                const s = String(p || '').replace(/[\\/]+$/, '');
                const i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
                return i >= 0 ? s.slice(i + 1) : s;
            }
            function dirName(p) {
                /* 统一走 lib/path-text.js：C:\foo 的目录是 C:\，不是 C:。 */
                if (window.PathText)
                    return window.PathText.dirname(p);
                const s = String(p || '');
                const i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
                return i > 0 ? s.slice(0, i) : '';
            }
            /* 上级目录只显示「最后两级」。完整路径在 title 里，
             * 因为 C:\Users\xxx\AppData\Local\Temp\... 这种长前缀每行都重复一遍，
             * 会把文件名挤成很小一截，同一目录下的文件还完全看不出差别。 */
            function shortDir(p) {
                const d = dirName(p);
                if (!d)
                    return '';
                const parts = d.replace(/\\/g, '/').split('/').filter(Boolean);
                // 盘符（C:）永远算第一段
                if (parts.length <= 3)
                    return d.replace(/\//g, '\\');
                return '…\\' + parts.slice(-2).join('\\');
            }
            function renderHead() {
                head.innerHTML = '';
                if (!items.length)
                    return;
                let total = 0, unknown = 0;
                for (const it of items) {
                    if (typeof it.size === 'number')
                        total += it.size;
                    else
                        unknown++;
                }
                head.appendChild(h('span', { class: 'fl-count' }, unknown
                    ? TV('list.countOnly', { n: items.length }, `共 ${items.length} 项`)
                    : TV('list.countAll', { n: items.length, size: fmtBytes(total) }, `共 ${items.length} 项，合计 ${fmtBytes(total)}`)));
                if (!locked) {
                    head.appendChild(h('button', {
                        class: 'btn btn-text btn-sm', onclick: (e) => { e.stopPropagation(); clearAll(); }
                    }, TT('list.clear', '清空')));
                }
            }
            /* 体积查询改成「先登记、后批量」：
             * 原来每个非虚拟条目都单独 invoke(Channels.CHANNELS.FS.STAT)，500 个文件就是 500 次 IPC 往返，
             * 主进程排队处理，列表体积要等很久才逐个冒出来。
             * 现在 fillSize 只把 (item, sizeEl) 记进待查队列，等这一帧的行都建好后
             * 由 flushSizes() 按 50 个一批发 fs:stat-multi，一次拿回整批大小。 */
            let pendingSizes = [], rows = [];
            let renderToken = 0;
            const SIZE_BATCH = 50;
            function fillSize(item, sizeEl) {
                // 虚拟条目（剪贴板图片等没有磁盘路径）：不 stat，直接显示来源
                if (item.virtual) {
                    sizeEl.textContent = item.sizeLabel || TT('list.clipboard', '剪贴板');
                    return;
                }
                // 已知体积（例如上次已经查到过）就直接用，不再问主进程
                if (item.size !== undefined && item.size !== null) {
                    sizeEl.textContent = item.isDir ? TT('list.folder', '文件夹') : fmtBytes(item.size);
                    return;
                }
                pendingSizes.push({ item, sizeEl });
            }
            async function flushSizes() {
                if (!pendingSizes.length)
                    return;
                const queue = pendingSizes;
                pendingSizes = [];
                for (let off = 0; off < queue.length; off += SIZE_BATCH) {
                    const slice = queue.slice(off, off + SIZE_BATCH);
                    const paths = slice.map((q) => q.item.path);
                    let stats = null;
                    try {
                        stats = await invoke(Channels.CHANNELS.FS.STAT_MULTI, paths);
                    }
                    catch (e) {
                        stats = null;
                    }
                    slice.forEach((q, k) => {
                        const st = stats && stats[k];
                        if (!st) {
                            q.sizeEl.textContent = '—';
                            return;
                        } // 不存在/无权限
                        q.item.size = st.size;
                        q.item.isDir = !!st.isDir;
                        if (!items.includes(q.item))
                            return; // 期间被删掉了
                        /* 文案与 fillSize 同一套 key：这里是"批量查完回来补写"的路径，
                         * 原来写死中文「文件夹」，英文界面下同一列表里先出现的条目是
                         * Folder、后补上的条目变成「文件夹」。 */
                        q.sizeEl.textContent = st.isDir ? TT('list.folder', '文件夹') : fmtBytes(st.size);
                    });
                    renderHead(); // 每批更新一次合计，不必每项都刷
                }
            }
            function makeRow(item, i) {
                const row = h('div', { class: 'fl-row' });
                row.dataset.i = String(i);
                row.dataset.path = item.path;
                row.appendChild(h('span', { class: 'fl-idx' }, String(i + 1)));
                // 行首插槽（缩略图等）：在序号之后、文件名之前
                if (rowStart) {
                    try {
                        rowStart(item, i, row);
                    }
                    catch (e) { }
                }
                // 默认内容永远渲染：文件名 + 上级目录 + 体积
                const main = h('div', { class: 'fl-main' });
                main.appendChild(h('span', { class: 'fl-name', title: item.path }, item.name));
                const d = shortDir(item.path);
                if (d)
                    main.appendChild(h('span', { class: 'fl-path', title: item.path }, d));
                row.appendChild(main);
                const sizeEl = h('span', { class: 'fl-size' }, item.virtual ? (item.sizeLabel || TT('list.clipboard', '剪贴板')) : '…');
                row.appendChild(sizeEl);
                if (!item.virtual)
                    fillSize(item, sizeEl);
                // 行尾插槽（状态标签、进度条、上下移按钮）
                if (rowEnd) {
                    try {
                        rowEnd(item, i, row);
                    }
                    catch (e) { }
                }
                const del = h('button', {
                    class: 'fl-del', title: TT('list.remove', '从列表移除'), 'aria-label': TT('list.removePrefix', '移除 ') + item.name,
                    onclick: (e) => { e.stopPropagation(); removeAt(i); }
                }, '×');
                del.disabled = locked;
                row.appendChild(del);
                return row;
            }
            /* 按序号取行：分批渲染尚未追加的行也按需建好并返回同一元素，摘要/进度可先写入，批次到位即显示。 */
            function rowAt(i) { return items[i] ? rows[i] || (rows[i] = makeRow(items[i], i)) : null; }
            /* 只取已经建好的行（含 rowAt 提前建好的），不触发建行 —— 调用方自行决定何时渲染。 */
            function peekRow(i) { return rows[i] || null; }
            function refresh() {
                body.innerHTML = '';
                pendingSizes = [];
                rows = [];
                const token = ++renderToken;
                emptyEl.style.display = items.length ? 'none' : '';
                renderHead();
                const finish = () => { if (token !== renderToken)
                    return; renderHead(); flushSizes(); };
                if (window.ChunkRender)
                    window.ChunkRender.render({ container: body, total: items.length, chunkSize: 60,
                        buildRow: (i) => rows[i] || (rows[i] = makeRow(items[i], i)), isCancelled: () => token !== renderToken, onDone: finish });
                else {
                    items.forEach((it, i) => body.appendChild(rows[i] = makeRow(it, i)));
                    finish();
                }
            }
            function notify() { refresh(); if (onChange)
                onChange(items.slice()); }
            async function removeAt(i) {
                const item = items[i];
                if (!item)
                    return false;
                if (locked) {
                    toast(TT('list.locked', '任务进行中，无法修改文件列表'), 'warn');
                    return false;
                }
                if (beforeRemove) {
                    let ok;
                    try {
                        ok = await beforeRemove(item, i);
                    }
                    catch (e) {
                        ok = true;
                    }
                    if (ok === false)
                        return false;
                    if (locked) {
                        toast(TT('list.locked', '任务进行中，无法修改文件列表'), 'warn');
                        return false;
                    }
                }
                const idx = items.indexOf(item);
                if (idx < 0)
                    return false;
                items.splice(idx, 1);
                notify();
                return true;
            }
            async function clearAll() {
                if (locked) {
                    toast(TT('list.locked', '任务进行中，无法修改文件列表'), 'warn');
                    return false;
                }
                if (beforeRemove) {
                    const snapshot = items.slice();
                    for (let i = 0; i < snapshot.length; i++) {
                        let ok;
                        try {
                            ok = await beforeRemove(snapshot[i], i);
                        }
                        catch (e) {
                            ok = true;
                        }
                        if (ok === false)
                            return false;
                    }
                    if (locked) {
                        toast(TT('list.locked', '任务进行中，无法修改文件列表'), 'warn');
                        return false;
                    }
                }
                items.length = 0;
                notify();
                return true;
            }
            /* 返回 { added, dup }：dup 是被去重挡下的数量（同一路径选两次不会出现两行）
             * 接受字符串路径，也接受 { path, name?, size?, virtual? } 对象 ——
             * 剪贴板/贴图这类没有磁盘路径的输入也要能在列表里占一行。 */
            function add(paths) {
                /* 【任务进行中不许改列表 —— 与 removeAt/clearAll 同一口径】
                 * 这两处早就有 locked 闸门，add 却漏了：转换正在跑的时候把新文件拖进来
                 * （或点「选择文件」）会直接替换/追加 items，而任务侧拿的还是开跑那一刻
                 * 的路径快照 —— 界面显示 5 个文件、实际只转了 2 个，用户无法理解。
                 * 锁定期内只提示、不改数据。 */
                if (locked) {
                    toast(TT('list.locked', '任务进行中，无法修改文件列表'), 'warn');
                    return { added: 0, dup: 0 };
                }
                const raw = Array.isArray(paths) ? paths : (paths == null ? [] : [paths]);
                const list = raw.map((x) => (typeof x === 'string' ? { path: x } : x))
                    .filter((x) => Boolean(x && typeof x.path === 'string' && x.path));
                let added = 0, dup = 0;
                if (single && list.length) {
                    items.length = 0;
                    const src = list[list.length - 1];
                    items.push({ path: src.path, name: src.name || baseName(src.path), size: src.size, isDir: false, virtual: !!src.virtual });
                    added = 1;
                    if (list.length > 1)
                        dup = list.length - 1;
                }
                else {
                    const seen = new Set(items.map((x) => normKey(x.path)));
                    for (const src of list) {
                        const k = normKey(src.path);
                        if (seen.has(k)) {
                            dup++;
                            continue;
                        }
                        seen.add(k);
                        items.push({ path: src.path, name: src.name || baseName(src.path), size: src.size, isDir: false, virtual: !!src.virtual });
                        added++;
                    }
                }
                if (added)
                    notify();
                else if (dup)
                    refresh();
                return { added, dup };
            }
            function remove(path) {
                const i = items.findIndex((x) => normKey(x.path) === normKey(path));
                return i >= 0 ? removeAt(i) : Promise.resolve(false);
            }
            /* 顺序对拼接、合并、图片转 PDF 这类工具是有意义的输入，所以列表要能调序 */
            function move(i, delta) {
                const j = i + delta;
                if (i < 0 || j < 0 || i >= items.length || j >= items.length)
                    return false;
                if (locked)
                    return false;
                const [it] = items.splice(i, 1);
                items.splice(j, 0, it);
                notify();
                return true;
            }
            function sortBy(fn) {
                if (locked)
                    return;
                /* 只重排、只重绘，**不触发 onChange**。
                 * 顺序类工具是在 onChange 里调用 sortBy 的，
                 * 若这里再调 notify() 就会 onChange → sortBy → onChange 无限递归。 */
                items.sort(fn);
                refresh();
            }
            function setLocked(v) {
                locked = !!v;
                // 运行中禁止增删：删掉正在处理的文件会让进度与结果对不上
                el.classList.toggle('locked', locked);
                /* 【不能 refresh()】refresh 会重建所有行，把各工具已经写进行里的
                 * 进度、状态标签、体积对比全部清掉 —— 一锁一定就把「已完成」变回「待处理」。
                 * 这里只把已有的删除按钮禁用/启用，并重画表头（表头里有「清空」按钮）。 */
                rows.forEach((row) => { row.querySelector('.fl-del').disabled = locked; });
                renderHead();
            }
            refresh();
            const api = {
                el, add, remove, clear: clearAll, refresh, setLocked, move, sortBy, rowAt, peekRow,
                get items() { return items; },
                get count() { return items.length; },
                get locked() { return locked; }
            };
            // 挂到 DOM 上：E2E 测试要能驱动真实组件（也给调试时在 DevTools 里手动操纵留个入口）
            el.__fl = api;
            return api;
        }
        /* ---------- 拖拽区 + 待处理列表 ----------
         * 把「拖拽区」和「文件列表」打包成一个整体，所有需要用户先攒一批文件
         * 再点开始的功能都用它，避免每个工具各写一套。
         *
         * 用法：
         *   const picker = filePicker({ text: '拖入或选择图片（可多选）', filters: imgFilters });
         *   picker.add(paths); picker.paths; picker.setLocked(true); picker.el
         *
         * 参数：
         *   text / textMore   空列表 / 已有内容时的拖拽区文案
         *   filter(p)         返回 false 的路径会被挡下并累计到 rejected（如只收图片）
         *   onReject(n, list) 被挡下时的提示（不给就静默）
         *   single            true = 单文件槽位（新文件顶替旧的）
         *   其余参数透传给 fileList
         */
        function filePicker(opts = {}) {
            const { text = '点击选择或拖拽文件到此处', textMore, sub = '', multiple = true, directory = false, filters, filter, onReject, onChange, single = false, beforeRemove, rowStart, rowEnd, emptyText, onBlob, autoPending = true, // 压缩页多入口时置 false，自行分流
            /* 【pickProps 必须解构出来再传下去 —— 曾经漏了，两个工具因此半坏】
             * dropzone() 里 props 的取法是
             *   pickProps || (directory ? ['openDirectory'] : (multiple ? [...] : ['openFile']))
             * 也就是说 pickProps 是"绕过默认组合"的唯一途径。
             * 而 filePicker 只是把 opts 里**自己列出的**字段转给 dropzone ——
             * 早期这一行的解构里没有 pickProps，下面 dropzone({...}) 也没传，
             * 于是调用方写的 pickProps 被**静默丢弃**，退回默认组合：
             *   · zip-tool     想要 openFile + openDirectory（要能选文件夹压缩），
             *                  实际拿到 ['openFile','multiSelections'] —— 选不到文件夹；
             *   · archive-7z   同理。
             *
             * 【但只修这一处还不够】那两个工具传的组合本身在 Windows 上就无效 ——
             * Electron 明确不支持双模对话框，会静默退化成纯目录选择器。
             * 所以 dropzone 里另有一层处理：检测到 openFile + openDirectory 同时出现时，
             * 先弹「选择文件 / 选择文件夹」二选一，再开对应的对话框。
             * 详见 pickFileOrFolder 的说明。 */
            pickProps } = opts;
            const fl = fileList({
                single, beforeRemove, rowStart, rowEnd, emptyText: emptyText || TT('list.emptyFiles', '还没有添加文件'),
                onChange: (items) => {
                    // 有内容时把拖拽区收成一条窄横条：省下的纵向空间留给列表
                    dz.classList.toggle('compact', items.length > 0 && !single);
                    if (dz.setMain)
                        dz.setMain(items.length ? (textMore || TT('dropzone.more', '继续添加文件（可多选）')) : text);
                    if (onChange)
                        onChange(items);
                }
            });
            const ownerTool = opts.toolId || window.__renderingTool || 'global';
            function defaultStartDir() {
                const RD = window.RecentDirs;
                if (!RD)
                    return '';
                if (fl.items.length)
                    return RD.dirname(fl.items[fl.items.length - 1].path);
                const root = (dz && dz.closest && dz.closest('.page')) || document;
                const inputs = root.querySelectorAll('input[type="text"], input:not([type])');
                for (let i = inputs.length - 1; i >= 0; i--) {
                    const v = String(inputs[i].value || '').trim();
                    if (!v || !RD.isAbs(v))
                        continue;
                    const last = v.split(/[\\/]/).filter(Boolean).pop() || '';
                    if (/[\\/]$/.test(v) || !/\.[a-z0-9]{1,8}$/i.test(last))
                        return v;
                    return RD.dirname(v);
                }
                return '';
            }
            const recentRow = div('recent-dirs');
            function renderRecentDirs() {
                const RD = window.RecentDirs;
                recentRow.innerHTML = '';
                if (!RD) {
                    recentRow.style.display = 'none';
                    return;
                }
                const dirs = RD.listForPicker(directory, pickProps, ownerTool);
                if (!dirs.length) {
                    recentRow.style.display = 'none';
                    return;
                }
                recentRow.style.display = '';
                recentRow.appendChild(h('span', { class: 'recent-dirs-label' }, TT('recentDirs.label', '最近目录')));
                for (const d of dirs) {
                    const label = RD.baseName(d) || d;
                    const chip = h('button', { class: 'btn btn-sm btn-text recent-dir-btn', title: d,
                        onclick: (e) => { if (e && e.stopPropagation)
                            e.stopPropagation(); if (dz && typeof dz.pickFrom === 'function')
                            dz.pickFrom(d); }
                    }, label);
                    chip.setAttribute('data-dir', d);
                    chip.setAttribute('aria-label', TT('recentDirs.openIn', '从该目录选择：') + d);
                    recentRow.appendChild(chip);
                }
            }
            const dz = dropzone({
                /* pickProps 必须在这一行传下去，否则调用方写的它会被静默丢弃 ——
                 * 见 filePicker 解构处那段说明（zip-tool / archive-7z 因此选不到文件夹）。 */
                text, sub, multiple: multiple && !single, directory, filters, pickProps, defaultDir: defaultStartDir,
                onPicked: () => {
                    renderRecentDirs();
                    /* 目录选择器本身不弹文件列表，选完可以直接看到快捷入口更新 */
                },
                onFiles: (paths, files) => {
                    const list = (paths || []).filter((p) => typeof p === 'string' && p);
                    // 拖拽时拿不到真实路径（如从浏览器拖来的图片）：交给调用方走 blob 分支
                    if (!list.length && files && files.length && onBlob) {
                        onBlob(files[0]);
                        return;
                    }
                    let ok = list, rejected = 0;
                    if (filter) {
                        ok = list.filter((p) => { try {
                            return filter(p);
                        }
                        catch (e) {
                            return false;
                        } });
                        rejected = list.length - ok.length;
                    }
                    const r = fl.add(ok);
                    if (rejected && onReject)
                        onReject(rejected, list.filter((p) => !ok.includes(p)));
                    else if (rejected)
                        toast(TV('list.ignored', { n: rejected }, `已忽略 ${rejected} 个不支持的文件`), 'warn');
                    // 重复项给个轻提示：用户拖了同一个文件两次，列表里却没多出来，不说明会以为是 bug
                    if (r.dup)
                        toast(TV('list.dup', { n: r.dup }, `跳过 ${r.dup} 个重复项`), 'info', 1200);
                    return r;
                }
            });
            const el = h('div', { class: 'picker' });
            el.appendChild(dz);
            el.appendChild(recentRow);
            el.appendChild(fl.el);
            renderRecentDirs();
            const api = {
                el, dz, list: fl,
                get paths() { return fl.items.map((x) => x.path); },
                get count() { return fl.count; },
                add: (p) => fl.add(p),
                clear: () => fl.clear(),
                setLocked: (v) => fl.setLocked(v),
                move: (i, d) => fl.move(i, d),
                sortBy: (fn) => fl.sortBy(fn),
                setMainText: (t) => dz.setMain && dz.setMain(t),
                /* 消费「全局拖拽/剪贴板面板」送来的待处理文件。
                 * 挂在 API 上而不只放在 setTimeout 里的原因见下方 consumePendingDrop。 */
                consumePendingDrop
            };
            el.__picker = api;
            /* ============ 接住「全局拖拽」送来的文件 ============
             *
             * 用户在窗口任意位置拖入文件、路由到本工具之后，文件路径放在
             * window.__pendingDrop 里（见 js/drop-open.js）。这里负责把它吃进来。
             *
             * 【为什么放在 filePicker 而不是让每个工具页各写一遍】
             * 40 多个工具都用 filePicker 选文件。如果在每个工具页里手写
             * 「取待处理文件 → 过滤 → add」，那是 40 份重复代码，而且必然
             * 有几处漏写 filter（把不支持的格式塞进列表）或漏调 onChange。
             * 只在 filePicker 里做一次，所有工具自动生效。
             *
             * 【为什么要用 setTimeout 而不是同步 add】
             * 工具页的 render 里通常接着 `page.appendChild(picker.el)` 并继续
             * 引用其它控件；同步 add 会在那些控件还没插进 DOM 时就触发
             * onChange（有些工具的 onChange 会去读同页的输入框，此时拿到 null）。
             * 推到下一个微/宏任务，等 render 跑完再接。
             *
             * 【只消费一次】takePending 取完即清空，所以用户之后手动再点「选择文件」
             * 不会被上次拖的文件污染。 */
            if (autoPending)
                setTimeout(() => { try {
                    consumePendingDrop();
                }
                catch (e) { /* 增强逻辑，失败不影响主功能 */ } }, 0);
            /* 【必须定义成 filePicker 作用域内的具名函数并挂到 API 上】
             *
             * 只放在 setTimeout 里有两种场景接不到：
             *   ① 工具页处于**保活复用**（app.js 的 keepAlive 命中后直接 return，
             *      不走 render）—— setTimeout 从未建立，文件 30 秒后静默蒸发；
             *   ② setTimeout(0) 执行时 window.__renderingTool 已经被下一次
             *      render 覆盖（快速连续切换工具时）。
             * 抽成方法后，app.js 的保活复用路径可以显式调它（按 __renderingTool
             * 找到页内的 picker），两条路径走同一份过滤/去重/提示逻辑。
             *
             * 【explicitToolId：复用路径必须把「正在看的那个工具」传进来】
             * 第四轮审查抓到的真实缺陷：保活复用时 __renderingTool 指向的是
             * **最后一次 render 过的工具**，不是用户眼前这一页。于是拖给 A 的文件
             * 被拿去和 B 比对 → takePending 判不匹配、返回 null、队列不清空，
             * 文件躺 30 秒后静默蒸发；反向错位时还会把 C 的文件塞进 A 的列表。
             * 剪贴板那条路径（app.js 的 consumePendingClip(rec.el, v.toolId)）一直是
             * 显式传 id 的，唯独拖拽这条漏了。调用方传 id 时以它为准。 */
            function filterPendingDropPaths(paths) {
                if (!filter)
                    return paths;
                const ok = paths.filter((p) => { try {
                    return filter(p);
                }
                catch (e) {
                    return false;
                } });
                const rejected = paths.length - ok.length;
                if (rejected && onReject)
                    onReject(rejected, paths.filter((p) => !ok.includes(p)));
                else if (rejected)
                    toast(TV('list.ignored', { n: rejected }, `已忽略 ${rejected} 个不支持的文件`), 'warn');
                return ok;
            }
            function consumePendingDrop(explicitToolId) {
                try {
                    const toolId = explicitToolId || window.__renderingTool;
                    if (!toolId)
                        return;
                    const pending = window.DropOpen && window.DropOpen.takePending
                        ? window.DropOpen.takePending(toolId, 30000) : null;
                    if (!pending || !pending.paths || !pending.paths.length)
                        return;
                    const ok = filterPendingDropPaths(pending.paths);
                    if (!ok.length)
                        return;
                    const r = fl.add(single ? ok.slice(0, 1) : ok);
                    if (r && r.dup)
                        toast(TV('list.dup', { n: r.dup }, `跳过 ${r.dup} 个重复项`), 'info', 1200);
                }
                catch (e) { /* 参数记忆/拖拽是增强，失败不能影响工具主功能 */ }
            }
            return api;
        }
        return { dropzone, fileList, filePicker, expandDroppedPaths, expandNotice };
    }
    window.UiFiles = { createFiles };
})();
