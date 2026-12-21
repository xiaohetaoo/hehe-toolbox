'use strict';
/* 变异测试预加载器：只在子进程内存里替换目标模块的一小段源码，
 * 磁盘上的仓库文件全程不改。由 scripts/mutation-test.js 通过 -r 注入。
 * 环境变量缺失时什么都不做，避免影响普通 require。
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');

(function install() {
  const targetRel = process.env.HEHE_MUTATE_FILE;
  if (!targetRel) return;

  const root = path.resolve(__dirname, '..', '..');
  const targetAbs = path.resolve(root, targetRel);
  const from = process.env.HEHE_MUTATE_FROM || '';
  const to = process.env.HEHE_MUTATE_TO || '';
  /** @type {any} */
  const ModuleAny = Module;
  const originalLoader = ModuleAny._extensions['.js'];

  ModuleAny._extensions['.js'] = function patchedLoader(/** @type {any} */ mod, /** @type {string} */ filename) {
    if (path.resolve(filename) !== targetAbs) return originalLoader(mod, filename);
    let source;
    try {
      source = fs.readFileSync(filename, 'utf8');
    } catch (e) {
      console.error('MUTATION_READ_ERROR ' + e.message);
      process.exit(2);
    }
    if (!source.includes(from)) {
      console.error('MUTATION_ANCHOR_MISSING ' + targetRel);
      process.exit(2);
    }
    const mutated = source.split(from).join(to);
    mod._compile(mutated, filename);
  };
})();