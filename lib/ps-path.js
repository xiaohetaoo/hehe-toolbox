'use strict';
/* Windows PowerShell 可执行文件定位。
 *
 * 【为什么不能直接写 'powershell.exe'】
 * 打包后的应用、测试子进程、被安全软件改写过的 PATH，都可能没有
 * `%SystemRoot%\System32\WindowsPowerShell\v1.0`。这时 spawn 会报
 * `ENOENT`，症状是「磁盘健康 / 文件占用 / 环境变量 / 录音」整块不可用，
 * 但日志里只有一句 spawn 失败，很难定位。
 *
 * 统一规则：先找系统绝对路径，找不到才退回 PATH 里的 `powershell.exe`。
 * 绝对路径存在时优先它，避免 PATH 里被放了一个同名假程序。
 */
const fs = require('fs');
const path = require('path');

/** @returns {string} powershell.exe 的绝对路径，或 PATH 回退名 */
function psExe() {
  const root = process.env.SystemRoot || 'C:\\Windows';
  const abs = path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  try {
    if (fs.existsSync(abs)) return abs;
  } catch (e) { /* 读不到就回退 */ }
  return 'powershell.exe';
}

/**
 * 判断一个命令名是不是 Windows PowerShell（允许带目录、允许 .exe）。
 * 只认 basename，避免把 `C:\tools\powershell-wrapper.cmd` 误认成系统 PowerShell。
 * @param {string} cmd
 * @returns {boolean}
 */
function isPowerShell(cmd) {
  const base = path.basename(String(cmd || '')).toLowerCase();
  return base === 'powershell' || base === 'powershell.exe';
}

/**
 * 把 powershell / powershell.exe 统一换成绝对路径；其它命令原样返回。
 * @param {string} cmd
 * @returns {string}
 */
function normalizePowerShell(cmd) {
  return isPowerShell(cmd) ? psExe() : cmd;
}

module.exports = { psExe, isPowerShell, normalizePowerShell };
