"use strict";
const CH = require('../lib/channels').CHANNELS;
module.exports = function register(deps) {
    const { handle, ps, makeCached, BrowserWindow, path, appDir, app, screen, hardenWindow, prefsGet, nativeImage, tempNames, fs, getAccent, getLang } = deps;
    /* ================= IPC: 窗口管理（置顶/透明度/置底） ================= */
    const WINMGR_CS = `
using System;using System.Text;using System.Runtime.InteropServices;using System.Diagnostics;
namespace HeheWin{public class Util{
[DllImport("user32.dll")] static extern bool EnumWindows(EnumWindowsProc cb, IntPtr l);
delegate bool EnumWindowsProc(IntPtr h, IntPtr l);
[DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
[DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
[DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
[DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
[DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x,int y,int cx,int cy,uint flags);
[DllImport("user32.dll")] static extern int SetWindowLong(IntPtr h,int i,int v);
[DllImport("user32.dll")] static extern bool SetLayeredWindowAttributes(IntPtr h, uint cr, byte alpha, uint flags);
[DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
public static void List(){ EnumWindows(delegate(IntPtr h, IntPtr l){ if(!IsWindowVisible(h)) return true; var sb=new StringBuilder(512); if(GetWindowText(h,sb,512)==0) return true; uint pid; GetWindowThreadProcessId(h,out pid); string pn=""; try{pn=Process.GetProcessById((int)pid).ProcessName;}catch{} int ex=GetWindowLong(h,-20); Console.WriteLine(h.ToInt64()+"\\t"+pid+"\\t"+(((ex&0x8)!=0)?1:0)+"\\t"+pn+"\\t"+sb.ToString().Replace("\\t"," ")); return true;}, IntPtr.Zero); }
public static string Topmost(long h, bool on){ SetWindowPos((IntPtr)h, on?new IntPtr(-1):new IntPtr(-2),0,0,0,0,0x3); return "OK"; }
public static string Bottom(long h){ SetWindowPos((IntPtr)h, new IntPtr(1),0,0,0,0,0x3); return "OK"; }
public static string Opacity(long h, int alpha){ var p=(IntPtr)h; int ex=GetWindowLong(p,-20); if(alpha>=255){ SetWindowLong(p,-20,ex & ~0x80000); } else { if((ex&0x80000)==0) SetWindowLong(p,-20,ex|0x80000); SetLayeredWindowAttributes(p,0,(byte)alpha,2);} return "OK"; }
/* 摆位置。三件事缺一不可：
 *   1) ShowWindow(SW_RESTORE)：最大化/最小化的窗口直接 SetWindowPos
 *      不会按预期移动（Win32 的既定行为，不是 bug）；
 *   2) SetWindowPos 用 SWP_NOZORDER | SWP_NOACTIVATE：不动 Z 序、不抢焦点
 *      —— 一次摆四个窗口时若每个都激活，最后焦点会落在最后一个上；
 *   3) 返回 "OK" 让调用方能区分「成功」与「静默没动」。 */
public static string Place(long h, int x, int y, int w, int hgt){
  var p=(IntPtr)h;
  ShowWindow(p, 9);
  SetWindowPos(p, IntPtr.Zero, x, y, w, hgt, 0x4 | 0x10);
  return "OK";
}
}}
`;
    async function winmgrRun(method) {
        const r = await ps('Add-Type -TypeDefinition @\'\n' + WINMGR_CS + '\n\'@\n' + method, 25000);
        return r.stdout;
    }
    /* 窗口句柄必须是正的安全整数：+hwnd 对 'abc'/NaN 会拼成 NaN 交给 C#，
     * 报错信息只剩解析失败。四个窗口操作共用这一处校验（R24-16）。 */
    function hwndNum(v) {
        const n = Number(v);
        if (!Number.isSafeInteger(n) || n <= 0)
            throw new Error('窗口句柄不合法：' + String(v));
        return n;
    }
    /* 【慢查询加缓存】实测单次 winmgr:list 在本机要数秒，
     * 而它只是只读查询、结果变化慢。缓存 30 秒，
     * 并发调用会合并成一次。渲染层传 { force: true } 可绕过（刷新按钮）。 */
    const cWinmgrList = makeCached(async () => {
        const out = await winmgrRun('[HeheWin.Util]::List()');
        const rows = [];
        for (const line of out.split(/\r?\n/)) {
            const p = line.split('\t');
            if (p.length >= 5 && /^\d+$/.test(p[0]))
                rows.push({ hwnd: p[0], pid: +p[1], topmost: p[2] === '1', proc: p[3], title: p.slice(4).join('\t') });
        }
        return rows;
    }, { ttlMs: 30000, name: 'winmgr:list' });
    handle(CH.WINMGR.LIST, (e, p) => cWinmgrList.get(!!(p && p.force)));
    handle(CH.WINMGR.TOPMOST, (e, hwnd, on) => winmgrRun(`[HeheWin.Util]::Topmost(${hwndNum(hwnd)}, ${on ? '$true' : '$false'})`));
    handle(CH.WINMGR.BOTTOM, (e, hwnd) => winmgrRun(`[HeheWin.Util]::Bottom(${hwndNum(hwnd)})`));
    handle(CH.WINMGR.OPACITY, (e, hwnd, alpha) => winmgrRun(`[HeheWin.Util]::Opacity(${hwndNum(hwnd)}, ${Math.max(20, Math.min(255, Number(alpha) | 0))})`));
    /* 把窗口摆到指定矩形（窗口布局工具）。
     *
     * 【参数全部强制取整并夹取】坐标来自渲染层的布局计算，理论上已经是整数，
     * 但 IPC 是信任边界之外 —— 传进来 NaN/负数会让 SetWindowPos 把窗口
     * 挪到屏幕外甚至出现诡异尺寸，而用户看不到任何报错。
     * 这里统一 (x|0) 再夹到合理范围。 */
    handle(CH.WINMGR.PLACE, (e, hwnd, x, y, w, hgt) => {
        const num = (v, lo, hi, def) => {
            const n = Number(v);
            if (!Number.isFinite(n))
                return def;
            return Math.max(lo, Math.min(hi, Math.round(n)));
        };
        const px = num(x, -30000, 30000, 0);
        const py = num(y, -30000, 30000, 0);
        /* 最小 100×80：再小就不是"窗口"了，而且有些应用会在极小时崩溃 */
        const pw = num(w, 100, 20000, 800);
        const ph = num(hgt, 80, 20000, 600);
        return winmgrRun(`[HeheWin.Util]::Place(${hwndNum(hwnd)}, ${px}, ${py}, ${pw}, ${ph})`);
    });
    /* ================= 屏幕标尺窗口 ================= */
    /* screen ruler floating window */
    const RULER_MIN_DEFAULT = 160;
    const RULER_THICK = { h: 56, v: 56 };
    let rulerGeom = null;
    let rulerWin = null;
    handle(CH.WIN.RULER, (e, dir) => {
        if (rulerWin && !rulerWin.isDestroyed())
            rulerWin.close();
        const horizontal = dir !== 'v';
        const w0 = horizontal ? 600 : RULER_THICK.v;
        const h0 = horizontal ? RULER_THICK.h : 600;
        const rw = new BrowserWindow({
            width: w0, height: h0,
            frame: false, transparent: true, alwaysOnTop: true, resizable: true,
            skipTaskbar: true, hasShadow: false,
            webPreferences: { preload: path.join(appDir, 'preload.bundle.js'), contextIsolation: true, sandbox: true,
                additionalArguments: ['--hehe-packaged=' + (app.isPackaged ? '1' : '0')] },
        });
        rulerWin = rw;
        hardenWindow(rw);
        /* 记录创建时的几何（位置由窗口管理器决定，用回读补齐一次 —— 之后就不再回读）。 */
        try {
            rulerGeom = rw.getBounds();
        }
        catch (e) {
            rulerGeom = { x: 0, y: 0, width: w0, height: h0 };
        }
        rw.setAlwaysOnTop(true, 'screen-saver');
        try {
            rw.setMaximizable(false);
        }
        catch (e) { /* 平台不支持 */ }
        try {
            rw.setFullScreenable(false);
        }
        catch (e) { /* 平台不支持 */ }
        const self = rw;
        self.on('closed', () => {
            if (rulerWin === self) {
                rulerWin = null;
                rulerGeom = null;
            }
        });
        rw.loadFile('ruler.html', { query: { dir: horizontal ? 'h' : 'v', accent: getAccent(), lang: getLang() } });
        return true;
    });
    handle(CH.WIN.RULER_CLOSE, () => {
        if (rulerWin && !rulerWin.isDestroyed())
            rulerWin.close();
        return true;
    });
    handle(CH.WIN.RULER_MOVE, (e, x, y) => {
        if (!rulerWin || rulerWin.isDestroyed())
            return false;
        const px = Math.round(Number(x) || 0), py = Math.round(Number(y) || 0);
        const disp = screen.getDisplayNearestPoint({ x: px + 20, y: py + 20 });
        const wa = disp.workArea;
        const [bw] = rulerWin.getSize();
        const cx = Math.min(Math.max(px, wa.x - bw + 40), wa.x + wa.width - 40);
        const cy = Math.min(Math.max(py, wa.y), wa.y + wa.height - 40);
        rulerWin.setPosition(cx, cy);
        /* 同步几何缓存：拖动与拉伸改的是同一份状态，漏了这句下次拉伸会跳回旧位置。 */
        if (rulerGeom) {
            rulerGeom.x = cx;
            rulerGeom.y = cy;
        }
        return true;
    });
    handle(CH.WIN.RULER_RESIZE, (e, w, h, anchor) => {
        if (!rulerWin || rulerWin.isDestroyed())
            return false;
        const cur = rulerGeom || rulerWin.getBounds();
        const horizontal = cur.width >= cur.height;
        const disp = screen.getDisplayNearestPoint({ x: cur.x + 20, y: cur.y + 20 });
        const wa = disp.workArea;
        const maxLen = horizontal ? wa.width : wa.height;
        const thick = horizontal ? RULER_THICK.h : RULER_THICK.v;
        let len = Math.round(horizontal
            ? (Number(w) || cur.width)
            : (Number(h) || cur.height));
        /* 下限可配置：取不到时用规格默认值 160，保证极端时序下不会变成 NaN 夹出怪尺寸。 */
        const minLenRaw = prefsGet('rulerMinLen');
        const minLen = (typeof minLenRaw === 'number' && minLenRaw > 0) ? minLenRaw : RULER_MIN_DEFAULT;
        len = Math.min(Math.max(len, minLen), maxLen);
        const next = horizontal
            ? { x: cur.x, y: cur.y, width: len, height: thick }
            : { x: cur.x, y: cur.y, width: thick, height: len };
        if (anchor === 'start') {
            if (horizontal)
                next.x = cur.x + cur.width - len;
            else
                next.y = cur.y + cur.height - len;
        }
        rulerGeom = next;
        rulerWin.setBounds(next);
        return true;
    });
    /* ================= 贴图置顶窗口 ================= */
    /* ================= IPC: 贴图置顶窗口 ================= */
    const pinKey = (id) => String(id == null ? '' : id);
    const pinWins = new Map();
    /** 按 id 找贴图窗口：键类型归一，已销毁的一律当作找不到。 */
    function pinWinOf(id) {
        const bw = pinWins.get(pinKey(id));
        return (bw && !bw.isDestroyed()) ? bw : null;
    }
    async function createPinWindow(srcPath) {
        const img = nativeImage.createFromPath(srcPath);
        const size = img.getSize();
        if (!size.width)
            throw new Error('无法读取图片');
        const wa = screen.getPrimaryDisplay().workAreaSize;
        const scale = Math.min(1, (wa.width * 0.5) / size.width, (wa.height * 0.7) / size.height);
        const bw = new BrowserWindow({
            width: Math.max(80, Math.round(size.width * scale)), height: Math.max(60, Math.round(size.height * scale)),
            frame: false, transparent: true, alwaysOnTop: true, resizable: false, skipTaskbar: true, hasShadow: true,
            webPreferences: { preload: path.join(appDir, 'preload.bundle.js'), contextIsolation: true, sandbox: true,
                additionalArguments: ['--hehe-packaged=' + (app.isPackaged ? '1' : '0')] },
        });
        hardenWindow(bw);
        bw.setAlwaysOnTop(true, 'screen-saver');
        const pinId = bw.id;
        pinWins.set(pinKey(pinId), bw);
        let pinCleaned = false;
        /* closed 后窗口对象上的 id / webContents 都不能再保证可读，Map 键与清理必须在创建时固定。 */
        function cleanupPin() {
            if (pinCleaned)
                return;
            pinCleaned = true;
            pinWins.delete(pinKey(pinId));
            try {
                if (tempNames.isOwnTempName(path.basename(srcPath)))
                    fs.rmSync(srcPath, { force: true });
            }
            catch (e) { /* 临时源图清理失败不阻断关闭 */ }
        }
        bw.on('closed', cleanupPin);
        try {
            await bw.loadFile('pin.html', { query: { id: String(pinId), src: srcPath, accent: getAccent(), lang: getLang() } });
        }
        catch (e) {
            try {
                if (!bw.isDestroyed())
                    bw.destroy();
            }
            catch (e2) { /* 已销毁 */ }
            cleanupPin();
            throw e;
        }
        return { id: pinId, w: size.width, h: size.height };
    }
    handle(CH.WIN.PIN_MOVE, (e, id, x, y) => {
        const bw = pinWinOf(id);
        if (!bw)
            return false; // 找不到就如实说没做到，不再假装成功
        bw.setPosition(Math.round(Number(x)), Math.round(Number(y)));
        return true;
    });
    handle(CH.WIN.PIN_RESIZE, (e, id, w, h) => {
        const bw = pinWinOf(id);
        if (!bw)
            return false;
        bw.setSize(Math.max(80, Math.round(Number(w))), Math.max(60, Math.round(Number(h))));
        return true;
    });
    handle(CH.WIN.PIN_CLOSE, (e, id) => {
        const bw = pinWinOf(id);
        if (!bw)
            return false;
        bw.close();
        return true;
    });
    /* 启动预热只需要填列表缓存；失败不阻塞首屏。 */
    return {
        warm: () => cWinmgrList.get().catch(() => { }),
        getRulerWin: () => rulerWin,
        pinWindows: () => Array.from(pinWins.values()),
        createPinWindow,
    };
};
