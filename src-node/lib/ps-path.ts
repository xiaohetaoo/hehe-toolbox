/* Windows PowerShell 可执行文件定位（TypeScript 源）。 */
import fs = require('fs');
import path = require('path');
export function psExe(): string {
  const root = process.env.SystemRoot || 'C:\\Windows';
  const abs = path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  try { if (fs.existsSync(abs)) return abs; } catch (e) { /* 读不到就回退 */ }
  return 'powershell.exe';
}
export function isPowerShell(cmd: unknown): boolean {
  const base = path.basename(String(cmd || '')).toLowerCase();
  return base === 'powershell' || base === 'powershell.exe';
}
export function normalizePowerShell(cmd: string): string {
  return isPowerShell(cmd) ? psExe() : cmd;
}