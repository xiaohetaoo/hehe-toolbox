'use strict';
/* 生成渲染层工具元数据清单（src-renderer/tool-manifest.ts 与编译产物 js/tool-manifest.js）。
 * 工具脚本改为按需加载后，首页/搜索/模块页只依赖这份清单；
 * 打开某个工具时才加载对应 js/tools/*.js。
 * 用法：node scripts/gen-tool-manifest.js [--check]
 * 修改任何 register({...}) 的工具元数据后必须重跑并提交清单。 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { readSrc } = require('./lib/harness');
const { buildOne } = require('./build-ts');

const ROOT = path.join(__dirname, '..');
const SRC_OUT = path.join(ROOT, 'src-renderer', 'tool-manifest.ts');
const OUT = path.join(ROOT, 'js', 'tool-manifest.js');
const TYPES_OUT = path.join(ROOT, 'types', 'tool-ids.d.ts');
const SPECIAL = new Set(['js/tools/i18n.js']);

function walkToolFiles() {
  const out = [];
  (function walk(dir) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(p);
      else if (ent.name.endsWith('.js')) {
        const rel = path.relative(ROOT, p).replace(/\\/g, '/');
        if (!SPECIAL.has(rel)) out.push(rel);
      }
    }
  })(path.join(ROOT, 'js', 'tools'));
  return out.sort();
}

function indexToolFiles() {
  /* index.html 已不再逐个列工具脚本（改为按需加载），清单自身保存稳定的加载/注册顺序：
   * 已存在清单中的文件顺序保持不变，新文件按路径排序追加到末尾。 */
  const known = [];
  if (fs.existsSync(OUT)) {
    const sandbox = { window: {} };
    vm.createContext(sandbox);
    vm.runInContext(readSrc(OUT, { raw: true }), sandbox);
    for (const m of sandbox.window.TOOL_MANIFEST || []) {
      if (m && m.file && !known.includes(m.file)) known.push(m.file);
    }
  }
  const disk = walkToolFiles();
  const out = known.filter((f) => disk.includes(f));
  for (const f of disk) if (!out.includes(f)) out.push(f);
  return out;
}

function proxyAny() {
  const fn = function () { return p; };
  const p = new Proxy(fn, {
    get(t, k) {
      if (k === Symbol.toPrimitive) return () => '';
      if (k === 'then') return undefined;
      if (k === 'toString') return () => '';
      if (k === 'length') return 0;
      if (k === Symbol.iterator) return function* () {};
      return p;
    },
    apply() { return p; },
    construct() { return p; },
  });
  return p;
}

function extractFromFile(rel) {
  const abs = path.join(ROOT, rel);
  const regs = [];
  const any = proxyAny();
  const capture = (o) => { regs.push(o); };
  const win = new Proxy({}, {
    get(t, k) { return k in t ? t[k] : any; },
    set(t, k, v) { t[k] = v; return true; },
  });
  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
    setTimeout, clearTimeout, setInterval, clearInterval,
  };
  sandbox.window = win;
  sandbox.globalThis = sandbox;
  win.register = capture;
  win.Registry = { register: capture };
  vm.createContext(sandbox);
  vm.runInContext(readSrc(rel, { raw: true, fileOnly: true }), sandbox, { filename: abs });
  return regs.map((o) => {
    const meta = { file: rel };
    for (const k of ['id', 'name', 'nameEn', 'module', 'icon', 'desc', 'descEn', 'keywords']) {
      if (o[k] !== undefined) meta[k] = o[k];
    }
    if (o.i18n) meta.i18n = true;
    if (typeof meta.id !== 'string' || !meta.id) throw new Error(rel + ' 中存在缺少 id 的工具');
    if (typeof meta.name !== 'string' || !meta.name) throw new Error(rel + ' 中工具 ' + meta.id + ' 缺少 name');
    return meta;
  });
}

function build() {
  const files = indexToolFiles();
  const list = [];
  for (const rel of files) {
    for (const meta of extractFromFile(rel)) list.push(meta);
  }
  const ids = new Set();
  for (const x of list) {
    if (ids.has(x.id)) throw new Error('重复工具 id：' + x.id);
    ids.add(x.id);
  }
  return list;
}

function render(list) {
  const body = list.map((x) => '  ' + JSON.stringify(x)).join(',\n');
  return '/* 自动生成，请勿手改：node scripts/gen-tool-manifest.js */\n' +
    'window.TOOL_MANIFEST = [\n' + body + '\n] satisfies ToolManifestEntry[];\n';
}

function renderTypes(list) {
  const ids = list.map((x) => "  | " + JSON.stringify(x.id)).join('\n');
  return '/* 自动生成，请勿手改：node scripts/gen-tool-manifest.js */\n' +
    'type ToolId =\n' + ids + ';\n\n' +
    'interface ToolManifestEntry {\n' +
    '  id: ToolId;\n' +
    '  file: string;\n' +
    '  name: string;\n' +
    '  nameEn?: string;\n' +
    '  module?: string;\n' +
    '  icon?: string;\n' +
    '  desc?: string;\n' +
    '  descEn?: string;\n' +
    '  keywords?: string[];\n' +
    '  i18n?: boolean;\n' +
    '}\n';
}

const list = build();
const text = render(list);
const typesText = renderTypes(list);
if (process.argv.includes('--check')) {
  const curSrc = fs.existsSync(SRC_OUT) ? readSrc(SRC_OUT, { raw: true }) : '';
  if (curSrc !== text) {
    console.error('src-renderer/tool-manifest.ts 已过期，请运行 node scripts/gen-tool-manifest.js');
    process.exit(1);
  }
  const compiled = buildOne(SRC_OUT, {}, false, { renderer: true }).code;
  const cur = fs.existsSync(OUT) ? readSrc(OUT, { raw: true }) : '';
  const curTypes = fs.existsSync(TYPES_OUT) ? fs.readFileSync(TYPES_OUT, 'utf8') : '';
  if (cur !== compiled) {
    console.error('js/tool-manifest.js 已过期，请运行 node scripts/gen-tool-manifest.js');
    process.exit(1);
  }
  if (curTypes !== typesText) {
    console.error('types/tool-ids.d.ts 已过期，请运行 node scripts/gen-tool-manifest.js');
    process.exit(1);
  }
  console.log('tool-manifest 与源码一致：' + list.length + ' 个工具');
} else {
  fs.mkdirSync(path.dirname(SRC_OUT), { recursive: true });
  fs.mkdirSync(path.dirname(TYPES_OUT), { recursive: true });
  fs.writeFileSync(SRC_OUT, text);
  fs.writeFileSync(TYPES_OUT, typesText);
  buildOne(SRC_OUT, {}, true, { renderer: true });
  console.log('已生成 src-renderer/tool-manifest.ts、js/tool-manifest.js 与 types/tool-ids.d.ts：' + list.length + ' 个工具');
}