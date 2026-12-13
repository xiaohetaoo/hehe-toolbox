#!/usr/bin/env node
/* 本地 NSIS 安装包构建器。
 *
 * 背景：electron-builder 的 nsis 目标会在打包末尾执行中间安装器来导出卸载器。
 * 本机安全软件会拦截这次执行，导致 dist:installer 失败。这个脚本直接调用
 * makensis 编译 installer/installer.nsi，卸载器由 NSIS 自己写，不执行任何
 * 中间产物，因此可作为本机/离线环境的兜底打包路径。
 *
 * 用法：node scripts/build-nsis-local.js
 * 前置：先跑过一次 electron-builder（dist/win-unpacked 存在且是新版）。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const pkg = require(path.join(root, 'package.json'));
const sourceDir = path.join(root, 'dist', 'win-unpacked');
const appExe = path.join(sourceDir, '核核工具箱.exe');
const iconFile = path.join(root, 'assets', 'icon.ico');
const scriptFile = path.join(root, 'installer', 'installer.nsi');
const outputFile = path.join(root, 'dist', `hehe-toolbox-Setup-${pkg.version}.exe`);

function fail(message) {
  console.error('FAIL ' + message);
  process.exit(1);
}

function findMakensis() {
  const candidates = [
    process.env.MAKENSIS,
    path.join(process.env.LOCALAPPDATA || '', 'electron-builder', 'Cache', 'nsis', 'nsis-3.0.4.1', 'makensis.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'electron-builder', 'Cache', 'nsis', 'Bin', 'makensis.exe'),
    'C:\\Program Files (x86)\\NSIS\\makensis.exe',
    'C:\\Program Files\\NSIS\\makensis.exe',
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  const where = spawnSync('where.exe', ['makensis.exe'], { encoding: 'utf8' });
  const line = String(where.stdout || '').split(/\r?\n/).map((s) => s.trim()).find(Boolean);
  if (line && fs.existsSync(line)) return line;
  return '';
}

if (!fs.existsSync(sourceDir) || !fs.existsSync(appExe)) {
  fail('缺少 dist/win-unpacked 或主程序，请先运行 npm run dist（或 electron-builder --win dir）');
}
if (!fs.existsSync(iconFile)) fail('缺少 assets/icon.ico');
if (!fs.existsSync(scriptFile)) fail('缺少 installer/installer.nsi');

const makensis = findMakensis();
if (!makensis) {
  fail('找不到 makensis.exe；请安装 NSIS，或先让 electron-builder 下载 NSIS 缓存');
}

if (fs.existsSync(outputFile)) fs.rmSync(outputFile, { force: true });

console.log('makensis: ' + makensis);
console.log('source  : ' + sourceDir);
console.log('output  : ' + outputFile);

const args = [
  '/INPUTCHARSET', 'UTF8',
  `/DAPP_VERSION=${pkg.version}`,
  `/DSOURCE_DIR=${sourceDir}`,
  `/DOUTPUT_FILE=${outputFile}`,
  `/DICON_FILE=${iconFile}`,
  scriptFile,
];
const result = spawnSync(makensis, args, { stdio: 'inherit' });
if (result.error) fail('启动 makensis 失败：' + result.error.message);
if (result.status !== 0) fail('makensis 退出码 ' + result.status);
if (!fs.existsSync(outputFile)) fail('makensis 没有生成输出文件');

const size = fs.statSync(outputFile).size;
console.log(`PASS 安装包已生成：${path.basename(outputFile)} (${size} B)`);
