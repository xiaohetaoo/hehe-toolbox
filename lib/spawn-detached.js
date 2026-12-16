'use strict';
/* 火后不理的子进程统一入口（taskkill / shutdown / explorer / 更新替换脚本…）。
 *
 * ============ 为什么要统一收口 ============
 * 项目里有一批「发出去就不管了」的辅助动作。但 Node 的 ChildProcess 在 spawn
 * 失败时（ENOENT / EACCES / 可执行文件损坏）会 emit 'error'；
 * **没有监听器时，这个 error 会升级成主进程的 uncaughtException** ——
 * 结果是：一条取消动作没生效，却写进 crash-log、还把下次启动标记成
 * 「上次异常退出」，让用户以为程序崩过。
 *
 * 实测过的两种失败形态（Windows）：
 *   · 可执行文件不存在     → 异步 emit 'error'（code=ENOENT），pid 为 undefined
 *   · 文件存在但不是可执行 → spawn() **同步抛**（Error: spawn UNKNOWN）
 * 所以「只包 try/catch」不够（接不到异步那一种），「只挂 error 监听」也不够
 * （接不到同步那一种），两者都必须有。
 *
 * ============ 为什么从 main.js 搬到 lib/ ============
 * ipc/media-ffmpeg.js 里另有 6 处 taskkill 是同样的形态，而它拿不到 main.js
 * 里的局部函数。early 版本只在 main.js 修了，媒体域照旧裸 spawn ——
 * 一次「修了一半」的加固比没修更危险：测试断言 main.js 已经没有裸 spawn，
 * 于是看起来这个问题已经解决。搬到 lib/ 之后两边 require 同一份实现，
 * 断言也可以按「整棵主进程树」来写，而不是只盯 main.js。
 *
 * 用法：
 *   const { spawnDetached } = require('./lib/spawn-detached');
 *   spawnDetached('taskkill', ['/pid', String(pid), '/t', '/f']);
 */

const { spawn } = require('child_process');

/**
 * 起一个不关心结果的子进程：失败当作「没做成」，不上升为崩溃。
 * @param {string} cmd
 * @param {string[]} [args]
 * @param {import('child_process').SpawnOptions} [opts] 额外选项（如 { detached: true, stdio: 'ignore' }）
 * @returns {import('child_process').ChildProcess|null} 同步失败时返回 null
 */
function spawnDetached(cmd, args, opts) {
  try {
    const child = spawn(cmd, args || [], Object.assign({ windowsHide: true }, opts || {}));
    /* 空监听的目的就是"把 fatal 变成可忽略"，不是遗漏处理 */
    child.on('error', () => {});
    try { child.unref(); } catch (e) { /* 已退出/无句柄时 unref 会抛，忽略 */ }
    return child;
  } catch (e) {
    /* spawn 本身同步抛（参数非法 / 文件不是可执行）也不能让调用方炸掉 */
    return null;
  }
}

/**
 * 起一个子进程，并等到它真的 spawn 成功才 resolve。
 *
 * 【为什么 SUPER.OPEN 不能用 spawnDetached】
 * spawnDetached 的 error 监听是空函数，调用方拿到的永远是一个 ChildProcess，
 * 于是 exe 路径失效 / 被杀软隔离时，界面会先 closeActive() 再“成功”返回，
 * 用户看到的就是「点了完全没反应」。打开文件是用户主动操作，必须把
 * ENOENT/EACCES 这类异步错误返回给卡片，而不是吞掉。
 *
 * 【为什么默认 windowsHide: false】
 * 这个 helper 只用于**用户主动要求打开的程序**（SUPER.OPEN / 打开方式对话框）。
 * 设成 true 时 Windows 会用隐藏窗口启动 GUI 程序：7zFM 这类程序进程在跑、
 * 文件夹被它占用，但桌面上没有窗口，用户既打不开也关不掉（实测
 * MainWindowHandle=0）。黑框控制台任务才需要隐藏，那些走 spawnDetached。
 *
 * 超时兜底：Windows 上个别 Shell 代理可能既不 emit spawn 也不 emit error；
 * 1.2 秒后仍返回 child，避免 UI 永远卡在“正在打开”。
 *
 * @param {string} cmd
 * @param {string[]} [args]
 * @param {import('child_process').SpawnOptions} [opts]
 * @returns {Promise<import('child_process').ChildProcess>}
 */
function spawnChecked(cmd, args, opts) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(cmd, args || [], Object.assign({ windowsHide: false }, opts || {}));
    } catch (e) {
      reject(e);
      return;
    }

    let settled = false;
    let timer = null;
    const finish = (err) => {
      if (settled) return;
      settled = true;
      if (timer) { clearTimeout(timer); timer = null; }
      /* error 已经由本 Promise 返回，后到的同类事件不应该再冒成未捕获异常 */
      child.on('error', () => {});
      if (err) reject(err);
      else {
        try { child.unref(); } catch (e) { /* 已退出/无句柄时忽略 */ }
        resolve(child);
      }
    };

    child.once('spawn', () => finish(null));
    child.once('error', (err) => finish(err));
    timer = setTimeout(() => finish(null), 1200);
  });
}

module.exports = { spawnDetached, spawnChecked };
