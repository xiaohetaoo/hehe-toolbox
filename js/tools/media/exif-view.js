/* 模块：多媒体处理 —— exif-view（任务 9 从 media.js 拆出，逻辑逐字搬移，未改语义） */
(function () {
    const Channels = window.Channels; // IPC 通道名常量（见 lib/channels.js）
    const { register } = window.Registry;
    const { escapeHtml, div, btn, toast, filePicker } = window.ui;
    const { invoke } = window.api;
    const S = window.Status; // 状态行语义状态（js/status.js）
    const MOD = 'media';
    const T = (zh, vars) => (typeof TT === 'function' ? TT('exif', zh, vars) : zh);
    register({
        id: 'exif-view', name: 'EXIF 信息查看', nameEn: 'EXIF Viewer', module: MOD, icon: 'eye', i18n: true,
        desc: '查看 JPEG 拍摄参数（时间/设备/GPS），支持一键清除', descEn: 'Inspect JPEG shooting parameters (time, device, GPS) and strip them',
        keywords: ['exif', '照片', '信息', '隐私'],
        render(page) {
            const result = div('');
            let analyzeSeq = 0;
            /* 【分析中的状态要能收】analyze() 先把结果区清空再 await 读盘。
             * 用户在 await 期间切走时，analyzeSeq 递增让旧结果不写回 —— 但结果区
             * 停在空白，而 picker 仍显示已选照片，回来像是「选了但没反应」。 */
            let analyzing = false;
            const LEAVE_TIP = T('已离开页面，读取已中断');
            /* 离开页面作废在飞的 EXIF 读取（模块缺失时是空壳，但 onLeave 仍执行）。 */
            const lc = window.registerPageLifecycle
                ? window.registerPageLifecycle('exif-view', {
                    onLeave() {
                        analyzeSeq++;
                        if (!analyzing)
                            return;
                        analyzing = false;
                        try {
                            result.innerHTML = '<div class="field-hint">' + LEAVE_TIP + '</div>';
                            S.set(result, 'left');
                        }
                        catch (e) { }
                    },
                    onEnter() {
                        try {
                            if (S.get(result) === 'left') {
                                result.innerHTML = '';
                                S.clear(result);
                            }
                        }
                        catch (e) { }
                    },
                })
                : null;
            if (!lc && window.App && App.onCleanup)
                App.onCleanup(() => {
                    analyzeSeq++;
                    if (analyzing) {
                        analyzing = false;
                        try {
                            result.innerHTML = '<div class="field-hint">' + LEAVE_TIP + '</div>';
                            S.set(result, 'left');
                        }
                        catch (e) { }
                    }
                });
            const picker = filePicker({
                text: T('拖入 JPEG 照片查看 EXIF'),
                single: true,
                emptyText: T('还没有选择照片'),
                filters: [{ name: T('照片'), extensions: ['jpg', 'jpeg'] }],
                onChange: (items) => {
                    if (items.length && !items[0].virtual)
                        analyze(items[0].path);
                    else
                        result.innerHTML = '';
                }
            });
            async function analyze(path) {
                const my = ++analyzeSeq;
                analyzing = true;
                result.innerHTML = '';
                try {
                    const r = await invoke(Channels.CHANNELS.FS.READ_FILE_B64, path);
                    if (my !== analyzeSeq)
                        return; // 连选两张时旧结果不许覆盖新结果（R24-35）
                    analyzing = false;
                    const buf = Uint8Array.from(atob(r.b64), c => c.charCodeAt(0));
                    const exif = window.ExifLib.parseExif(buf);
                    if (!exif || !Object.keys(exif).length) {
                        result.appendChild(div('empty-tip', T('未找到 EXIF 信息（可能已被清除或不是照片）')));
                        return;
                    }
                    const card = div('card');
                    card.style.border = '1px solid var(--border)';
                    card.appendChild(window.ui.kvGrid(Object.entries(exif)));
                    result.appendChild(card);
                    const cleanBtn = btn(T('清除 EXIF 并保存副本'), 'btn-danger-plain', async () => {
                        // 输出必须唯一：固定 -noexif.jpg 会让第二次点击静默覆盖前一次的结果
                        try {
                            const out = await invoke(Channels.CHANNELS.FS.UNIQUE_PATH, path.replace(/\.jpe?g$/i, '') + '-noexif.jpg');
                            /* 等唯一路径期间换图/离页：不写无人认领的副本，也不弹跨页提示。 */
                            if (my !== analyzeSeq || !result.isConnected)
                                return;
                            await invoke(Channels.CHANNELS.FS.WRITE_FILE_B64, out, stripExif(buf));
                            if (my === analyzeSeq && result.isConnected)
                                toast(T('已保存无 EXIF 副本：{p}', { p: out }), 'success');
                        }
                        catch (e) {
                            if (my === analyzeSeq && result.isConnected)
                                toast(T('保存失败：{e}', { e: window.api.errText(e) }), 'error');
                        }
                    }, 'refresh');
                    result.appendChild(div('form-row', cleanBtn));
                }
                catch (e) {
                    if (my === analyzeSeq) {
                        analyzing = false;
                        result.innerHTML = `<div class="field-err">${escapeHtml(window.api.errText(e))}</div>`;
                    }
                }
            }
            /* EXIF 解析已抽到 lib/exif.js（纯函数、可单测，也被
             * 「按拍摄时间批量重命名」复用）。这里只保留 stripExif ——
             * 那是「删除 EXIF 段」的写操作，与"读"是两件事，且只有本工具用。 */
            function isStandaloneJpegMarker(marker) {
                /* 无长度字段的 marker：SOI(0xD8)、TEM(0x01)、RST0~7(0xD0~0xD7)。
                 * 对它们读长度字段毫无意义，只能跳过这一个字节。 */
                return marker === 0xD8 || marker === 0x01 || (marker >= 0xD0 && marker <= 0xD7);
            }
            function findJpegExifDrops(b, dv) {
                // remove APP1 segment
                /* 要删的 APP1 可能有**多段**：照片里 EXIF 与 XMP 各占一段 APP1
                 * （Adobe / Google 导出的文件很常见），XMP 里同样能带 GPS 坐标。
                 * 旧实现遇到第一段 APP1 就 return，第二段原样留在副本里 ——
                 * 界面写着「已保存无 EXIF 副本」，定位信息却还在。 */
                const drops = []; // [start, end) 区间，按出现顺序
                let offset = 2;
                while (offset < b.length) {
                    if (b[offset] !== 0xFF) {
                        offset++;
                        continue;
                    }
                    /* 【跳过 marker 前的填充 0xFF】JPEG 规范允许在 marker 前放任意多个
                     * 0xFF 填充字节。旧实现把遇到的第一个 0xFF 当作 marker 起点、
                     * 直接读 offset+1 当 marker 字节，一旦遇上填充就会：marker 被读成
                     * 0xFF、长度字段读成垃圾值，于是
                     *   · offset 乱跳 → 整段扫不到 APP1，「清除 EXIF」静默保存了一张
                     *     仍带 GPS 信息的副本（这是隐私功能，失败必须成立）；
                     *   · 或越过文件末尾 → getUint16 抛 RangeError，界面只报"失败"。
                     * 相机直出文件通常没有填充，但拼接/二次处理过的文件可能有。 */
                    let m = offset + 1;
                    while (m < b.length && b[m] === 0xFF)
                        m++;
                    if (m >= b.length)
                        break;
                    const marker = b[m];
                    if (isStandaloneJpegMarker(marker)) {
                        offset = m + 1;
                        continue;
                    }
                    if (m + 2 >= b.length)
                        break;
                    const size = dv.getUint16(m + 1);
                    /* 段长字段含自身 2 字节，合法值必然 >= 2。小于 2 说明文件已损坏，
                     * 按它前进会原地打转（死循环）甚至倒退。 */
                    if (size < 2)
                        break;
                    if (marker === 0xE1) {
                        const segEnd = m + 1 + size; // 该段结束位置（不含）
                        if (segEnd > b.length)
                            break; // 损坏：段越界，宁可不删
                        drops.push([offset, segEnd]); // 先记账，循环结束后统一拼接
                        offset = segEnd;
                        continue;
                    }
                    if (marker === 0xDA)
                        break;
                    offset = m + 1 + size;
                }
                return drops;
            }
            function dropExifSegments(b, drops) {
                if (!drops.length)
                    return b;
                /* 统一拼接：drops 里的区间按出现顺序、互不重叠，保留其余字节原样。
                 * 没有 APP1 时 out 就是 b 本身（输出与输入逐字节相同）。 */
                const cut = drops.reduce((a, r) => a + (r[1] - r[0]), 0);
                const out = new Uint8Array(b.length - cut);
                let oi = 0, cur = 0;
                for (const [s, e] of drops) {
                    out.set(b.subarray(cur, s), oi);
                    oi += s - cur;
                    cur = e;
                }
                out.set(b.subarray(cur), oi);
                return out;
            }
            function bytesToBase64Chunked(out) {
                // 【分块转换】不能写 String.fromCharCode(...b) —— 展开运算符会把整个
                // Uint8Array 作为实参压入调用栈，实测 1,000,000 字节即抛
                // RangeError: Maximum call stack size exceeded。
                // 一张不带 EXIF 的普通大图（>1MB）会直接崩溃。
                let bin2 = '';
                for (let i = 0; i < out.length; i += 0x8000)
                    bin2 += String.fromCharCode.apply(null, out.subarray(i, i + 0x8000));
                return btoa(bin2);
            }
            function stripExif(b) {
                const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
                return bytesToBase64Chunked(dropExifSegments(b, findJpegExifDrops(b, dv)));
            }
            page.appendChild(div('card', div('card-title', T('照片')), picker.el, result));
        }
    });
})();
