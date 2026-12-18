'use strict';
/* 测试共用：读取按工具懒加载清单与加载器（不依赖 DOM 行为）。 */
const path = require('path');
const vm = require('vm');
const { readSrc } = require('./harness');
const ROOT = path.join(__dirname, '..', '..');

function loadManifest() {
  const sb = { window: {} };
  vm.createContext(sb);
  vm.runInContext(readSrc('js/tool-manifest.js', { raw: true }), sb);
  return sb.window.TOOL_MANIFEST || [];
}

function hasFile(file) {
  return loadManifest().some((x) => x.file === file);
}

function files() {
  return new Set(loadManifest().map((x) => x.file));
}

function loadToolLoader(doc) {
  const sb = { window: {}, document: doc || { createElement() { return {}; }, head: { appendChild() {} } } };
  sb.globalThis = sb;
  vm.createContext(sb);
  vm.runInContext(readSrc('js/tool-loader.js', { raw: true }), sb);
  return sb.window.ToolLoader;
}

function scriptsIn(html) {
  return [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
}

function indexScripts() {
  return scriptsIn(readSrc('index.html', { raw: true }));
}

module.exports = { ROOT, loadManifest, hasFile, files, loadToolLoader, scriptsIn, indexScripts };