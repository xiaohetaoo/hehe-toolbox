'use strict';
/* 通用拆分执行器：把检查通过的域搬成模块。
 *
 * 【为什么单独一个执行器而不是每次手写】
 * 前两次拆分，脚本都是现场改的，每次都有小错（路径、转义、插入点）。
 * 这次统一成「按检查结果生成」：
 *   · 依赖清单来自 split-check.js 的结论
 *   · 跨域共享 let 先提出来
 *   · 反向导出自动附加
 */
const fs = require('fs');
const path = require('path');

const ROOT = 'D:/zcode/hehe';
const MAIN = ROOT + '/main.js';
const { locateDomain } = require(ROOT + '/scripts/split-ipc-domain');

/**
 * @param {object} cfg
 * @param {string} cfg.keyword         域关键词
 * @param {string} cfg.outFile         输出模块文件名（如 'file-search.js'）
 * @param {string} cfg.title           模块头注释标题
 * @param {string} cfg.why             为什么要搬（写进注释）
 * @param {string[]} cfg.inject        需要注入的名字（从检查结果得来）
 * @param {string[]} cfg.moduleRequires 模块内自己 require 的（如 "const CH = require('../lib/channels').CHANNELS;"）
 * @param {string[]} cfg.reExport      反向导出的名字
 */
function run(cfg) {
  const lines = fs.readFileSync(MAIN, 'utf8').split(/\r?\n/);
  const loc = locateDomain(lines, cfg.keyword);
  if (!loc) throw new Error('找不到域：' + cfg.keyword);

  const body = lines.slice(loc.start - 1, loc.end);
  console.log('域 ' + loc.title + '：L' + loc.start + ' ~ L' + loc.end);

  /* ---- 生成模块 ---- */
  const HEAD = [
    "'use strict';",
    '/* ' + cfg.title,
    ' *',
    ' * ' + cfg.why,
    ' *',
    ' * 【拆分纪律】与已拆的 sys-info / exec-process / net-lan 等一致：',
    ' * · 整段照抄，只做机械替换（外部能力通过 ctx 注入）',
    ' * · handle 必须用注入的那个 —— CAP_GATED_CHANNELS 门禁只在 main.js 的包装层里',
    cfg.reExport.length
      ? ' * · 被其他域共用的实现由本模块反向导出：' + cfg.reExport.join(' / ')
      : null,
    ' */',
    '',
    ...cfg.moduleRequires,
    '',
    '/**',
    ' * @param {' + cfg.inject.map((n) => n + ': any').join(', ') + '} ctx',
    ' */',
    'module.exports = function register(ctx) {',
    '  const {',
    '    ' + cfg.inject.join(', ') + ',',
    '  } = ctx;',
    '',
  ].filter((x) => x !== null);

  const FOOT = [
    '',
    cfg.reExport.length
      ? '  /* 【反向导出】被其他域共用的实现。复制一份会让两处实现分叉，\n'
        + '   * 所以由本模块导出、main.js 解构取用 —— 与 fs-ops 导出 writeFileAtomic 同理。 */\n'
        + '  return { ' + cfg.reExport.join(', ') + ' };'
      : '  return {};',
    '};',
    '',
  ];

  const out = HEAD.concat(
    body.map((l) => (l.trim() ? '  ' + l : l)),
    FOOT,
  ).join('\n');

  fs.writeFileSync(path.join(ROOT, 'ipc', cfg.outFile), out, 'utf8');
  console.log('已生成 ipc/' + cfg.outFile + '（' + out.split('\n').length + ' 行）');

  /* ---- 替换 main.js ---- */
  const BLOCK = [
    '/* ================= ' + loc.title.trim().replace(/^IPC:\s*/, '') + ' ================= */',
    '/* 本域已搬到 ipc/' + cfg.outFile + '。',
    ...(cfg.why.startsWith('【') ? [] : [' * ' + cfg.why]),
    ' */',
    "const " + cfg.varName + " = require('./ipc/" + cfg.outFile.replace(/\.js$/, '') + "')({",
    '  ' + cfg.inject.join(', ') + ',',
    '});',
    ...(cfg.reExport.length
      ? ['/* 取回被其他域共用的实现（见模块头注释） */',
        'const { ' + cfg.reExport.join(', ') + ' } = ' + cfg.varName + ';']
      : []),
  ];

  lines.splice(loc.start - 1, loc.end - loc.start + 1, ...BLOCK);
  fs.writeFileSync(MAIN, lines.join('\r\n'));
  console.log('已替换，main.js 现有 ' + lines.length + ' 行');

  const { execFileSync } = require('child_process');
  for (const f of ['main.js', 'ipc/' + cfg.outFile]) {
    try {
      execFileSync(process.execPath, ['--check', path.join(ROOT, f)], { encoding: 'utf8' });
      console.log('✓ ' + f);
    } catch (e) {
      console.log('✗ ' + f + '：' + String(e.stderr || e.message).split(/\r?\n/)[0]);
    }
  }
}

module.exports = { run };
