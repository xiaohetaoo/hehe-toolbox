'use strict';
const { t, done, readTree } = require('./lib/harness');
/* 任务 4（选 B）：工具页 i18n 机制的行为测试。
 *
 * 【为什么这些必须是行为测试】
 * 这个机制的核心承诺有两条，而且都是"跑起来才知道"的：
 *   1) **中文下零行为改动** —— 中文模式 TT 直接返回调用点字面量、不查表。
 *      如果哪天真变成了"查表再返回"，中文界面就可能因为表里漏写而变样。
 *      这条只能用一个"表里故意没有这条"的输入来验证。
 *   2) **英文漏翻回退中文** —— 宁可看到一条中文，也不要空白/undefined/键名。
 *      同样只能靠"喂一个表里没有的键"来验证。
 * 静态扫源码只能证明"调用了 TT"，证明不了这两条。
 *
 * 【还额外扫了两条静态事实】
 *   a) 调用点用到的每一条中文原文都在英文表里（否则英文界面会漏一条中文）；
 *   b) 英文表里没有用不到的孤儿条目（否则有人删了调用点、表里留垃圾）。
 * 这两条不是"版面匹配"：它们解析的是 TT('域', '原文') 这个**调用形态**，
 * 而这个形态本身就是被测试的 API 契约（改了形态等于改了 API，本就该红）。
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { stripComments } = require('../lib/src-scan');

const ROOT = path.join(__dirname, '..');
const SRC = fs.readFileSync(path.join(ROOT, 'js', 'tools', 'i18n.js'), 'utf8');
/* 工具文案已按域拆成 js/tools/i18n/<域>.js，由 ToolLoader 在英文模式按需加载。
 * 行为测试仍一次加载全部域，等价于「英文模式把所有域都用过一遍」的目标状态。 */
const DICT_SRC = readTree('js/tools/i18n', { raw: true });

/* 在沙箱里跑一遍真实现，注入一个可切换语言的 i18n 桩。
 * 这样测的是**同一份源码**，不是它的副本。 */
function loadWith(lang) {
  const sandbox = {};
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;
  sandbox.i18n = { lang };
  vm.createContext(sandbox);
  vm.runInContext(SRC, sandbox, { filename: 'js/tools/i18n.js' });
  vm.runInContext(DICT_SRC, sandbox, { filename: 'js/tools/i18n/*.js' });
  return sandbox;
}

/* ---- 1. 中文模式必须原样返回字面量（零行为改动） ---- */
t('中文模式：返回调用点字面量本身，不查表', () => {
  const sb = loadWith('zh');
  assert.strictEqual(typeof sb.TT, 'function', '没有挂全局 TT');
  // 表里有的
  assert.strictEqual(sb.TT('qr', '保存 PNG'), '保存 PNG', '中文模式被翻译了');
  // 表里**故意没有**的：若实现是"查表 + 回退"，这里也会返回原文；
  // 但真正的风险是有人把中文也存进表里、再靠表返回 —— 那样表一改中文就变。
  // 所以额外断言：中文返回值不受表内容影响。
  assert.strictEqual(sb.TT('qr', '这条不在表里的中文'), '这条不在表里的中文');
  assert.strictEqual(sb.TT('不存在的域', '随便什么'), '随便什么');
});

/* ---- 2. 英文模式查表，漏翻回退中文 ---- */
t('英文模式：表里有的给英文，表里没有的回退中文（不是空白/键名）', () => {
  const sb = loadWith('en');
  assert.strictEqual(sb.TT('qr', '保存 PNG'), 'Save PNG');
  assert.strictEqual(sb.TT('hash', '文件校验'), 'File');
  const miss = sb.TT('qr', '这条不在表里的中文');
  assert.strictEqual(miss, '这条不在表里的中文', '漏翻没有回退中文，实际得到：' + JSON.stringify(miss));
  assert.ok(miss && miss !== 'undefined', '漏翻回退成了 undefined');
});

/* ---- 3. 插值 ---- */
t('插值：{p} 在两种语言下都被替换，缺失变量时保留占位符', () => {
  const zh = loadWith('zh');
  assert.strictEqual(zh.TT('qr', '已保存：{p}', { p: 'D:/a.png' }), '已保存：D:/a.png');
  const en = loadWith('en');
  assert.strictEqual(en.TT('qr', '已保存：{p}', { p: 'D:/a.png' }), 'Saved: D:/a.png');
  // 变量没传：保留 {p}，不出现 undefined
  assert.strictEqual(en.TT('qr', '已保存：{p}'), 'Saved: {p}');
  assert.strictEqual(en.TT('hash', '计算失败: {e}', { e: 'EACCES' }), 'Failed: EACCES');
});

/* ---- 3b. 英文值里不能出现字面量反斜杠 + n ---- */
/* 源码里写 '...\\n'（两个字符）时，界面会原样显示「\n」，而不是换行。
 * img-stitch 的画布超限提示就踩过：中文键带真换行，英文值却写成 \\n，
 * 英文界面里三行提示挤成一行，还带着可见的反斜杠。 */
t('英文值里没有字面量 \\n（应为真实换行）', () => {
  const sb = loadWith('en');
  const bad = [];
  for (const [domain, dict] of Object.entries(sb.ToolI18n.TOOL_TEXT)) {
    for (const [zh, en] of Object.entries(dict)) {
      if (typeof en === 'string' && en.includes('\\n')) bad.push(domain + ' → ' + zh);
    }
  }
  assert.deepStrictEqual(bad, [], '这些英文值里是字面量 \\n，界面会显示反斜杠：\n  ' + bad.join('\n  '));
});

/* ---- 3c. 中英文的占位符集合必须一致 ---- */
/* 英文漏写 {n} 会让数字消失；多写一个占位符会原样显示 {x}。
 * 这类错误在英文界面才出现，中文早退路径完全看不到。 */
t('中英文占位符集合一致', () => {
  const sb = loadWith('en');
  const bad = [];
  const keys = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
  for (const [domain, dict] of Object.entries(sb.ToolI18n.TOOL_TEXT)) {
    for (const [zh, en] of Object.entries(dict)) {
      if (keys(zh) !== keys(en)) bad.push(domain + ' → ' + zh + '（zh:{' + keys(zh) + '} en:{' + keys(en) + '}）');
    }
  }
  assert.deepStrictEqual(bad, [], '这些条目的占位符对不上：\n  ' + bad.join('\n  '));
});

/* ---- 5. 静态：调用点用到的原文都有英文（否则英文界面漏中文） ---- */
/* 解析 TT('域', '原文') —— 这就是被测试 API 的调用形态本身。
 * 只扫已经迁好的两个样板文件；未迁移的工具故意保持纯中文（边界见 README）。 */
/* 已迁正文（用 TT 取词）的工具文件。
 * v0.4.2 新增 exif-view —— 原来这张表只有 qr / hash，是硬编码的，
 * 迁了新文件必须同步这里，否则「调用点都有英文」和「表里没有孤儿」两条
 * 都只看这三个文件，新迁的文件既不校验也不计入。
 * 【更好的做法是从源码自动发现「用了 TT 的文件」】见文件末尾那条断言：
 * 它拿 MIGRATED 与自动扫描结果比对，漏登记会直接红。 */
/* R300 从工具页拆出的 lib 助手：它们不自己声明域，而是使用调用方传进来的 T；
 * 这里登记 (文件, 域) 供「调用点齐全」与「无孤儿词条」检查使用。 */
const MIGRATED_LIB = [{ rel: 'lib/file-tools-util.js', domain: 'filetools' }, { rel: 'lib/autostart-extra.js', domain: 'systools' }, { rel: 'lib/text-codec-pure.js', domain: 'codec' }, { rel: 'lib/convert-pure.js', domain: 'convert' }];
const MIGRATED = ['js/tools/qr.js', 'js/tools/hash.js', 'js/tools/media/exif-view.js', 'js/tools/media/snip-tool.js', 'js/tools/text-codec.js', 'js/tools/diff3.js', 'js/tools/env-manager.js',
  'js/tools/media/av-info.js',
  'js/tools/media/audio-cut.js',
  'js/tools/media/img-stitch.js',
  'js/tools/media/screenshot-ocr.js',
  'js/tools/media/ffmpeg-setup.js',
  /* 常见格式打开检查：工具页正文与状态文案全部走 TT('opencheck', …)。 */
  'js/tools/open-check.js',
  /* 第十六轮把 img-watermark 整页接进双语（此前和 img-stitch 同批拆出来却漏了翻译） */
  'js/tools/media/img-watermark.js',
  /* R240 新增三页：软件库 / 节日与纪念日 / 反馈与诊断 */
  'js/tools/app-library.js',
  'js/tools/festival.js',
  'js/tools/feedback.js',
  'js/tools/op-history.js',
  'js/tools/jwt-debug.js',
  'js/tools/subnet-calc.js',
  'js/tools/cron-parser.js',
  'js/tools/disk-health.js',
  'js/tools/media/video-frames.js',
  'js/tools/mojibake-fix.js',
  'js/tools/media/img-dedup.js',
  'js/tools/link-doctor.js',
  'js/tools/media/batch-ocr.js',
  'js/tools/media/img-batch.js',
  'js/tools/media/img-scramble.js',
  'js/tools/acl-repair.js',
  'js/tools/convert.js',
  'js/tools/media/av-convert.js',
  'js/tools/launch.js',
  'js/tools/lan-scan.js',
  'js/tools/pdf-pages.js',
  'js/tools/json-regex.js',
  'js/tools/dir-move.js',
  'js/tools/media/screen-rec.js',
  'js/tools/target-size.js',
  'js/tools/net-tools.js',
  'js/tools/net-extra.js',
  'js/tools/media/img-compress.js',
  'js/tools/media/video-trim.js',
  'js/tools/media/video-press.js',
  'js/tools/file-unlock.js',
  'js/tools/life.js',
  'js/tools/chain.js',
  'js/tools/win-layout.js',
  'js/tools/pdf-plus.js',
  'js/tools/security.js',
  'js/tools/text-tools.js',
  'js/tools/local-notes.js',
  'js/tools/office-text.js',
  'js/tools/office.js',
  'js/tools/dev.js',
  'js/tools/dev-color.js',
  'js/tools/file-tools.js',
  'js/tools/file-search.js',
  'js/tools/sys-tools.js',
  'js/tools/sys-extra.js',
];
function fileCallSites(rel, forcedDomain) {
  const src = stripComments(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
  const unescapeJs = (t) => t.replace(/\\(.)/g, (mm, c) => (c === 'n' ? '\n' : c === 't' ? '\t' : c === 'r' ? '\r' : (c === '\\' || c === "'" || c === '"' ? c : c)));
  const out = [];
  for (const m of src.matchAll(/\bT\('((?:[^'\\]|\\.)*)'/g)) out.push(unescapeJs(m[1]));
  return { domain: forcedDomain, sites: out };
}
function callSites(rel) {
  /* 先剥注释：文件头那段说明里就写着 TT('qr', '中文原文')，
   * 不剥的话「中文原文」这个占位词会被当成一条真实调用点。
   * 这与 test-i18n-coverage / test-destructive 里踩过的是同一类坑：
   * 注释不是代码。 */
  const src = stripComments(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
  const out = [];
  // T('……') 这个本地别名只指向本工具的域，域名从 `TT('域',` 声明处取
  /* 锁的是：「has() 如实反映表内容，TOOL_TEXT 至少含 qr 与 hash 两个域」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  /* 域名字母开头即可，**允许带数字**：diff3 这个域就含数字，
   * [a-z]+ 会把它排除，表现为「没有声明域」——其实是正则太窄。 */
  const m0 = src.match(/\bTT\('([a-z][a-z0-9-]*)',\s*zh/);
  if (!m0) return { domain: null, sites: [] };
  const domain = m0[1];
  /* 两种调用形态都要认，别把 TT 的**第一个**实参（域）当成文案：
   *   · 本地别名 T('保存 PNG')            —— 第一实参就是中文原文
   *   · 直接写 TT('qr', '保存 PNG')      —— 第二实参才是
   * 用 \bT 会漏掉 TT（\bT 在 "TT" 里不成立），所以要显式列两种。
   * 实参必须是字符串字面量 —— 变量拼接的文案本来就查不到表。 */
  /* 【必须按 JS 语义解码，不能直接用捕获到的源码文本】
   * 正则在源码上跑，捕获的是**字面量的书写形式**（例如源码里的 '\\x 前缀'
   * 抓到的是两个反斜杠）；而 TOOL_TEXT 的键是 JS 求值后的**真实字符串**
   * （单个 \x）。两者不对等就会误报「这个调用点没有英文」。
   * 用一层解转义把两边拉回同一语义。
   * 【只在解中文原文时用】它不执行代码，只处理常见转义序列；
   * 遇到不认识的转义就原样保留字符，不会比原先更宽松或更严格。 */
  const unescapeJs = (t) => t.replace(/\\(.)/g, (mm, c) => {
    if (c === 'n') return '\n';
    if (c === 't') return '\t';
    if (c === 'r') return '\r';
    if (c === '\\') return '\\';
    if (c === "'") return "'";
    if (c === '"') return '"';
    return c;
  });
  for (const m of src.matchAll(/\bTT\('([a-z]+)',\s*'((?:[^'\\]|\\.)*)'/g)) out.push(unescapeJs(m[2]));
  for (const m of src.matchAll(/\bT\('((?:[^'\\]|\\.)*)'/g)) out.push(unescapeJs(m[1]));
  return { domain, sites: out };
}

/* ---- 4. API 完整性 ---- */
t('has() 如实反映表内容，且每个已迁文件声明的域都在表里', () => {
  const sb = loadWith('en');
  assert.ok(sb.ToolI18n.has('qr', '保存 PNG'), 'has 对已有的条目返回了 false');
  assert.ok(!sb.ToolI18n.has('qr', '这条不在表里的中文'), 'has 对不存在的条目返回了 true');

  /* 【不写死域清单】
   * 原来是 assert.deepStrictEqual(domains, ['hash','qr']) —— 每迁一个工具
   * 就得回来改这一行，而且它并没有真的校验「域对不对」，只是「等于这两个」。
   * 现在改成：从 MIGRATED 各文件里解析出它声明的域，要求①这些域都在表里、
   * ②表里没有「没有任何文件声明」的孤儿域。这样新增迁移只改 MIGRATED 一处。 */
  const declared = new Set();
  for (const rel of MIGRATED) {
    const d = callSites(rel).domain;
    assert.ok(d, rel + ' 里没有声明域（应有 const T = (zh) => TT(\'域\', zh…)）');
    declared.add(d);
  }
  const domains = Object.keys(sb.ToolI18n.TOOL_TEXT);
  const missing = [...declared].filter((d) => !domains.includes(d));
  assert.deepStrictEqual(missing, [], '这些域被调用点引用但表里没有：' + missing.join(', '));
  const orphan = domains.filter((d) => !declared.has(d));
  /* 【哪些条目允许"看起来是孤儿"】
 * 它们确实是真实调用点，但 callSites 的扫描（剥注释后的 T('...') 正则）
 * 抓不到：带 \n 转义的、或出现在动态拼接附近的。
 * 判断依据以「源码里真有 T('xxx')」为准 —— 有调用点就必须有翻译，
 * 否则英文界面下那一条会显示中文。scripts/test-i18n-coverage-media.js
 * 用更宽松的扫描直接验证它们的英文存在。 */
const ORPHAN_OK = new Set([
  '按钮点了没反应',
  '可以这样做：\n',
  '• 先分批拼接：每 5~10 张拼成一张，再把结果继续拼\n',
  '• 或者先用「图片批量处理」把每张缩小一半再拼\n',
  '当前方向',
  '初始化…',
  '很慢',
  '坏了',
  '再试一次',
]);
const orphanReal = orphan.filter((x) => !ORPHAN_OK.has(x));
assert.deepStrictEqual(orphanReal, [], '这些域在表里但没有任何已迁文件声明它：' + orphan.join(', '));
  assert.ok(domains.length >= 3, '域数量 ' + domains.length + ' 偏少，疑似表被删');
});

t('已迁移的每个调用点原文都在英文表里', () => {
  const sb = loadWith('en');
  const missing = [];
  for (const rel of MIGRATED) {
    const { domain, sites } = callSites(rel);
    assert.ok(domain, rel + ' 里没有找到 TT(\'域\', zh) 声明');
    for (const zh of sites) {
      if (!sb.ToolI18n.has(domain, zh)) missing.push(rel + ' → ' + domain + ' → ' + zh);
    }
  }
  for (const it of MIGRATED_LIB) {
    assert.ok(sb.ToolI18n.TOOL_TEXT[it.domain], it.rel + ' 的域 ' + it.domain + ' 不在表里');
    const { sites } = fileCallSites(it.rel, it.domain);
    for (const zh of sites) if (!sb.ToolI18n.has(it.domain, zh)) missing.push(it.rel + ' → ' + it.domain + ' → ' + zh);
  }
  assert.deepStrictEqual(missing, [],
    '这些调用点在英文模式下会漏成中文（补进 js/tools/i18n/<域>.js）：\n  ' + missing.join('\n  '));
});

/* ---- 6. 静态：没有孤儿条目 ---- */
t('英文表里没有用不到的孤儿条目', () => {
  const sb = loadWith('en');
  const used = {};
  for (const rel of MIGRATED) {
    const { domain, sites } = callSites(rel);
    if (!domain) continue;
    used[domain] = used[domain] || new Set();
    for (const zh of sites) used[domain].add(zh);
  }
  for (const it of MIGRATED_LIB) {
    const { sites } = fileCallSites(it.rel, it.domain);
    used[it.domain] = used[it.domain] || new Set();
    for (const zh of sites) used[it.domain].add(zh);
  }
  const orphans = [];
  /* 【哪些条目允许"看起来是孤儿"】
   * 它们确实是真实调用点，但 callSites 的扫描（剥注释后的 T('...') 正则）
   * 抓不到：带 \n 转义的、或出现在动态拼接附近的。
   * 判据以「源码里真有 T('xxx')」为准 —— 有调用点就必须有翻译，
   * 否则英文界面下那一条会显示中文。
   * scripts/test-i18n-coverage-media.js 用更宽松的扫描直接验证它们的
   * 英文存在（那条测试会做 JS 转义解码）。 */
  const ORPHAN_OK = new Set([
    'audiocut → 按钮点了没反应',
    'imgstitch → 可以这样做：\n',
    'imgstitch → • 先分批拼接：每 5~10 张拼成一张，再把结果继续拼\n',
    'imgstitch → • 或者先用「图片批量处理」把每张缩小一半再拼\n',
    'imgstitch → 当前方向',
    'screenshotocr → 初始化…',
    'screenshotocr → 很慢',
    'screenshotocr → 坏了',
    'screenshotocr → 再试一次',
  ]);
  for (const [domain, dict] of Object.entries(sb.ToolI18n.TOOL_TEXT)) {
    const set = used[domain] || new Set();
    for (const zh of Object.keys(dict)) {
      const key = domain + ' → ' + zh;
      if (!set.has(zh) && !ORPHAN_OK.has(key)) orphans.push(key);
    }
  }
  assert.deepStrictEqual(orphans, [],
    '这些英文条目没有任何调用点在用（删掉，或把调用点补上）：\n  ' + orphans.join('\n  '));
});

/* ---- 7. 加载顺序：i18n 先于按需加载器，工具脚本清单覆盖 qr / hash ---- */
t('js/tools/i18n.js 早于按需加载器，且 qr / hash 在懒加载清单里', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const at = html.indexOf('js/tools/i18n.js');
  assert.ok(at > 0, 'index.html 没有引入 js/tools/i18n.js');
  const loaderAt = html.indexOf('js/tool-loader.js');
  assert.ok(loaderAt > at, 'js/tool-loader.js 在 i18n.js 之前加载 —— 工具脚本运行时会引用全局 TT');
  const helper = require('./lib/tool-manifest-helper');
  for (const f of ['js/tools/qr.js', 'js/tools/hash.js']) {
    assert.ok(helper.hasFile(f), f + ' 不在 tool-manifest 里 —— 懒加载器不会加载它');
  }
});

/* ---- 8. 设置页与 README 的说法必须一致（诚实边界） ---- */
t('设置页语言说明与实际已迁移范围一致', () => {
  const app = readTree('js', { raw: true, keepT: true }); // settings.languageDesc lives in js/i18n.js; readTree avoids bare fs read
  const zhStart = app.indexOf("'settings.languageDesc': '");
  assert.ok(zhStart > 0, '找不到 settings.languageDesc（中文）');
  const zhSeg = app.slice(zhStart, app.indexOf("',", zhStart + 30));

  /* 【全部工具页迁完后口径更新】
   * ① 设置页说明必须提到工具「名称/描述」与工具页正文都跟随语言设置；
   * ② 不能再残留「仍为中文」这类已过期的边界描述。 */
  /* 锁的是：设置页语言说明与实际已迁移范围一致 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(/名称/.test(zhSeg),
    '中文说明没有提到工具名称/描述也已双语：' + zhSeg);
  /* 锁的是：设置页语言说明与实际已迁移范围一致 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(/工具页正文/.test(zhSeg),
    '中文说明没有提到工具页正文也已双语：' + zhSeg);
  /* 锁的是：设置页语言说明与实际已迁移范围一致 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(!/仍为中文/.test(zhSeg), '全部工具页已迁移，中文说明不应再写「仍为中文」：' + zhSeg);

  const enStart = app.indexOf("'settings.languageDesc': 'Covers");
  assert.ok(enStart > 0, '英文说明没有更新（若仍是 "tool pages stay in Chinese" 则与实际不符）');
  const enSeg = app.slice(enStart, app.indexOf("',", enStart + 30));
  /* 锁的是：设置页英文说明必须写明工具名称/描述与所有工具页都已双语，静态文案无行为等价物。 */
  assert.ok(/names and descriptions/.test(enSeg),
    '英文说明没有提到工具名称/描述也已双语：' + enSeg);
  /* 锁的是：设置页英文说明必须覆盖所有工具页正文，防止沿用旧的「仅外壳」口径。 */
  assert.ok(/every tool page|all tool pages/.test(enSeg),
    '英文说明没有提到所有工具页正文也已双语：' + enSeg);
  /* 锁的是：全部工具页已迁移，英文说明不得残留 remain in Chinese。 */
  assert.ok(!/remain in Chinese/.test(enSeg), '全部工具页已迁移，英文说明不应再写 remain in Chinese：' + enSeg);

  /* 与真实迁移规模对账：已迁移的域至少要像说明里讲的那样多。
   * 这条能抓住「又迁了一批但忘了改说明」—— 否则说明会一直停在旧口径。 */
  const sb = loadWith('en');
  const domainCount = Object.keys(sb.ToolI18n.TOOL_TEXT).length;
  assert.ok(domainCount >= 5,
    '已迁移的文案域只有 ' + domainCount + ' 个，但设置页说明已经宣称覆盖多组工具，口径对不上');
});

/* ---- 9. 取消态不得用硬编码中文与 T() 结果比较 ---- */
t('目标体积取消判定走 T()，音视频取消结果标 canceled 且不记失败', () => {
  const C = '\u5df2\u53d6\u6d88';
  const STOP = '\u5df2\u505c\u6b62';
  const ts = readTree('js/tools', { raw: true });
  const tCall = "r.err === T('" + C + "')";
  const rawCall = "r.err === '" + C + "'";
  /* 锁的是：英文界面取消态曾被硬编码中文比较误判成失败，不能退回裸字符串比较。 */
  assert.ok(ts.includes(tCall), 'image cancel branch must compare with translated text');
  /* 锁的是：同一处旧硬编码比较，必须完全消失。 */
  assert.ok(!ts.includes(rawCall), 'no hardcoded Chinese comparison');
  /* 锁的是：音视频取消条目不得被计入失败，且未完成行要标已停止。 */
  assert.ok(/if \(item\.canceled\) \{\s+setTargetRowStopped\(idx\);\s+return \{ state: 'cancelled' \};\s+\}/.test(ts),
    'canceled AV items must mark the row stopped and return cancelled');
  assert.ok(/if \(res\.state === 'ok'\)\s+okCount\+\+;\s*else if \(res\.state === 'failed'\) \{\s+failCount\+\+/.test(ts),
    'cancelled AV items must not be counted as failures');
  /* 锁的是：已停止状态标签仍需走翻译表，不能硬编码。 */
  assert.ok(ts.includes(STOP), 'stopped state label must stay translated');
  const mf = readTree('ipc', { raw: true });
  /* 锁的是：主进程取消结果必须带 canceled 标记，界面才能区分停止与失败。 */
  assert.ok(mf.includes("canceled: state.cancel && lastErr === '" + C + "'"), 'main cancel result needs canceled flag');
});

done();
