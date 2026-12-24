"use strict";
const CH = require('../lib/channels').CHANNELS;
module.exports = function register(deps) {
    const { handle, ps, screen, desktopCapturer, clipboard, nativeImage, solarlunar } = deps;
    const lazyRequire = require('../lib/lazy-require');
    const getSolar = () => solarlunar || lazyRequire('solarlunar');
    /* screen */
    handle(CH.SCREEN.CURSOR, () => {
        const pt = screen.getCursorScreenPoint();
        const d = screen.getDisplayNearestPoint(pt);
        return { x: pt.x, y: pt.y, display: { bounds: d.bounds, scaleFactor: d.scaleFactor } };
    });
    handle(CH.SCREEN.CAPTURE, async () => {
        const pt = screen.getCursorScreenPoint();
        const display = screen.getDisplayNearestPoint(pt);
        const sources = await desktopCapturer.getSources({
            types: ['screen'],
            thumbnailSize: { width: Math.round(display.size.width * display.scaleFactor), height: Math.round(display.size.height * display.scaleFactor) },
        });
        /* 与 ipc/snip.js 同一口径：拿不到 display_id 时不能无条件取第一路画面，
         * 否则副屏上截到的是主屏内容（拖出标签的跟手预览会显示错的窗口）。
         * 只有一块屏、或者截的本来就是主屏时才允许兜底。 */
        let src = sources.find(s => s.display_id === String(display.id));
        if (!src) {
            const primary = screen.getPrimaryDisplay();
            if (sources.length === 1 || String(primary.id) === String(display.id))
                src = sources[0];
        }
        if (!src)
            throw new Error('无法定位当前显示器的画面（多屏时 display_id 不匹配）');
        return {
            dataUrl: src.thumbnail.toDataURL(),
            display: { bounds: display.bounds, scaleFactor: display.scaleFactor, size: display.size },
            cursor: { x: pt.x, y: pt.y },
        };
    });
    /* clipboard */
    handle(CH.CLIP.WRITE_TEXT, (e, text) => { clipboard.writeText(text); return true; });
    handle(CH.CLIP.READ_TEXT, () => clipboard.readText());
    /* 【空图不能静默清空剪贴板】nativeImage.createFromDataURL 遇到坏 dataUrl
     * （非 base64、剪贴板被别的程序写坏、渲染层截图为空）返回空图，
     * 而 clipboard.writeImage(空图) 的结果是**把用户原来的剪贴板清掉** ——
     * 调用方还会收到 true，界面以为复制成功。这里先判空再写。 */
    handle(CH.CLIP.WRITE_IMAGE, (e, dataUrl) => {
        const img = nativeImage.createFromDataURL(typeof dataUrl === 'string' ? dataUrl : '');
        if (img.isEmpty())
            throw new Error('图片数据无效，未写入剪贴板');
        clipboard.writeImage(img);
        return true;
    });
    handle(CH.CLIP.READ_IMAGE, () => {
        const img = clipboard.readImage();
        if (img.isEmpty())
            return null;
        return img.toDataURL();
    });
    /* lunar */
    handle(CH.LUNAR.S2L, (e, y, m, d) => getSolar().solar2lunar(y, m, d));
    /* 【整月一次返回】日历页要点一次翻月就渲染 28~31 格，原来逐日 await
     * 31 次串行 IPC。农历换算是纯计算，一次算完整月没有任何额外代价，
     * 却把 31 次往返压成 1 次。
     * 返回数组下标记为「日 - 1」（第 1 天在 [0]），空位由调用方按星期补。
     * 单日算失败时该位置为 null 而不是整体抛错 —— 一个月里某天出问题
     * 不该让整张日历变空白。 */
    handle(CH.LUNAR.MONTH, (e, y, m) => {
        const yy = Number(y), mm = Number(m);
        if (!Number.isInteger(yy) || !Number.isInteger(mm) || mm < 1 || mm > 12) {
            throw new Error('月份参数不合法');
        }
        /* 该月有多少天：下个月第 0 天 = 本月最后一天 */
        const days = new Date(yy, mm, 0).getDate();
        const out = [];
        for (let d = 1; d <= days; d++) {
            try {
                out.push(getSolar().solar2lunar(yy, mm, d));
            }
            catch (err) {
                out.push(null);
            }
        }
        return { year: yy, month: mm, days, items: out };
    });
    handle(CH.LUNAR.L2S, (e, y, m, d, leap) => getSolar().lunar2solar(y, m, d, Boolean(leap)));
    /* qrcode (main side, lib is CJS) */
    handle(CH.QR.GENERATE, async (e, text, opts = {}) => {
        const QRCode = require('qrcode');
        /** @type {Record<string, unknown>} */
        let o = {};
        if (opts && typeof opts === 'object')
            Object.assign(o, opts);
        const buf = await QRCode.toBuffer(text, {
            type: 'png', width: Number(o.size) || 320, margin: o.margin != null ? o.margin : 2,
            errorCorrectionLevel: o.level || 'M',
            color: { dark: o.dark || '#1D2129', light: o.light || '#FFFFFF' },
        });
        return { b64: buf.toString('base64') };
    });
    /* qr:save 已移除：全项目无调用方，前端早已改用 fs:write-file-b64 自己落盘。
     * 这条通道曾经是「参数直接来自渲染层、却没有覆盖保护」的任意路径写文件入口，
     * 后来又补了闸门；但既无人调用，最干净的做法是删掉，
     * 少一个入口就少一处将来被人重新接上去的风险。 */
    /* ================= IPC: 电池健康度 ================= */
    handle(CH.SYS.BATTERY_DETAIL, async () => {
        try {
            const design = await ps(`@(Get-CimInstance -Namespace root\\wmi -ClassName BatteryStaticData | Select-Object DesignedCapacity) | ConvertTo-Json -Compress`, 15000);
            const full = await ps(`@(Get-CimInstance -Namespace root\\wmi -ClassName BatteryFullChargedCapacity | Select-Object FullChargedCapacity) | ConvertTo-Json -Compress`, 15000);
            const d = design.stdout.trim() ? JSON.parse(design.stdout) : null;
            const f = full.stdout.trim() ? JSON.parse(full.stdout) : null;
            const designCap = Array.isArray(d) ? d[0]?.DesignedCapacity : d?.DesignedCapacity;
            const fullCap = Array.isArray(f) ? f[0]?.FullChargedCapacity : f?.FullChargedCapacity;
            if (!designCap || !fullCap)
                return null;
            return { designCap, fullCap, health: Math.min(100, Math.round(fullCap / designCap * 1000) / 10) };
        }
        catch (err) {
            return null;
        }
    });
};
