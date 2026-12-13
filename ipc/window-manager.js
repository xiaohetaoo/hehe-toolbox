'use strict';
/* 窗口管理 IPC：列出可见窗口、置顶/置底、透明度、摆放矩形。
 *
 * 从 main.js 搬出的原因：这段代码主要是内嵌 C# 与 Win32 参数校验，
 * 与主进程的窗口创建/托盘/更新逻辑没有关系；放在单独模块里可以单独审查
 * 句柄校验和坐标夹取，也避免 main.js 继续变长。
 *
 * 依赖全部注入：ps 执行 PowerShell、makeCached 提供 30 秒列表缓存、
 * handle 注册 IPC。模块不 require main.js，也不碰任何全局单例。
 */
const CH = require('../lib/channels').CHANNELS;

module.exports = function register(deps) {
  const { handle, ps, makeCached } = deps;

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
  if (!Number.isSafeInteger(n) || n <= 0) throw new Error('窗口句柄不合法：' + String(v));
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
    if (p.length >= 5 && /^\d+$/.test(p[0])) rows.push({ hwnd: p[0], pid: +p[1], topmost: p[2] === '1', proc: p[3], title: p.slice(4).join('\t') });
  }
  return rows;
}, { ttlMs: 30000, name: 'winmgr:list' });
handle(CH.WINMGR.LIST, (e, p) => cWinmgrList.get(!!(p && p.force)));
handle(CH.WINMGR.TOPMOST, (e, hwnd, on) => winmgrRun(`[HeheWin.Util]::Topmost(${hwndNum(hwnd)}, ${on ? '$true' : '$false'})`));
handle(CH.WINMGR.BOTTOM, (e, hwnd) => winmgrRun(`[HeheWin.Util]::Bottom(${hwndNum(hwnd)})`));
handle(CH.WINMGR.OPACITY, (e, hwnd, alpha) => winmgrRun(`[HeheWin.Util]::Opacity(${hwndNum(hwnd)}, ${Math.max(20, Math.min(255, alpha | 0))})`));
/* 把窗口摆到指定矩形（窗口布局工具）。
 *
 * 【参数全部强制取整并夹取】坐标来自渲染层的布局计算，理论上已经是整数，
 * 但 IPC 是信任边界之外 —— 传进来 NaN/负数会让 SetWindowPos 把窗口
 * 挪到屏幕外甚至出现诡异尺寸，而用户看不到任何报错。
 * 这里统一 (x|0) 再夹到合理范围。 */
handle(CH.WINMGR.PLACE, (e, hwnd, x, y, w, hgt) => {
  const num = (v, lo, hi, def) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return def;
    return Math.max(lo, Math.min(hi, Math.round(n)));
  };
  const px = num(x, -30000, 30000, 0);
  const py = num(y, -30000, 30000, 0);
  /* 最小 100×80：再小就不是"窗口"了，而且有些应用会在极小时崩溃 */
  const pw = num(w, 100, 20000, 800);
  const ph = num(hgt, 80, 20000, 600);
  return winmgrRun(`[HeheWin.Util]::Place(${hwndNum(hwnd)}, ${px}, ${py}, ${pw}, ${ph})`);
});

  /* 启动预热只需要填列表缓存；失败不阻塞首屏。 */
  return { warm: () => cWinmgrList.get().catch(() => {}) };
};
