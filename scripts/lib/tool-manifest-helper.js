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

function loadToolLoader(doc, extraWindow) {
  const sb = { window: Object.assign({}, extraWindow || {}), document: doc || { createElement() { return {}; }, head: { appendChild() {} } } };
  sb.globalThis = sb;
  vm.createContext(sb);
  vm.runInContext(readSrc('js/tool-loader.js', { raw: true }), sb);
  return sb.window.ToolLoader;
}

/* 在沙箱里加载 js/lazy-libs.js，返回 window.LazyLib（只读 GROUPS/纯函数，不真正注入脚本）。 */
function loadLazyLib() {
  const sb = { window: {}, document: { readyState: 'loading', createElement() { return { src: '', onload: null, onerror: null, parentNode: null }; }, head: { appendChild() {} } } };
  sb.globalThis = sb;
  vm.createContext(sb);
  vm.runInContext(readSrc('js/lazy-libs.js', { raw: true }), sb);
  return sb.window.LazyLib;
}

function scriptsIn(html) {
  return [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
}

function indexScripts() {
  return scriptsIn(readSrc('index.html', { raw: true }));
}

module.exports = { ROOT, loadManifest, hasFile, files, loadToolLoader, loadLazyLib, scriptsIn, indexScripts };