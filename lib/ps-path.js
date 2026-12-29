"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.psExe = psExe;
exports.isPowerShell = isPowerShell;
exports.normalizePowerShell = normalizePowerShell;
/* Windows PowerShell 可执行文件定位（TypeScript 源）。 */
const fs = require("fs");
const path = require("path");
function psExe() {
    const root = process.env.SystemRoot || 'C:\\Windows';
    const abs = path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    try {
        if (fs.existsSync(abs))
            return abs;
    }
    catch (e) { /* 读不到就回退 */ }
    return 'powershell.exe';
}
function isPowerShell(cmd) {
    const base = path.basename(String(cmd || '')).toLowerCase();
    return base === 'powershell' || base === 'powershell.exe';
}
function normalizePowerShell(cmd) {
    return isPowerShell(cmd) ? psExe() : cmd;
}
