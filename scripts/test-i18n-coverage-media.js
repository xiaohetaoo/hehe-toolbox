'use strict';
/* 5 个工具的小工具正文 i18n 迁移检查。
 *
 * ============ 锁的是什么 ============
 * ① 迁移后的工具必须真的在英文模式下显示英文（不是"改了源码但没生效"）
 * ② 中文模式必须原样返回字面量（"中文零行为改动"是这套机制的核心承诺）
 * ③ 未翻译的条目必须回退中文，不能是空白/undefined/键名
 * ④ 表里不许有"中文键对应中文值"的假翻译（那等于没翻）
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { readTree } = require('./lib/harness');

const ROOT = path.resolve(__dirname, '..');

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

/** 载入工具文案运行时 + 全部分域词典，返回 { tt, setLang } */
function loader() {
  const sb = { window: null, globalThis: null, console };
  sb.window = sb;
  sb.globalThis = sb;
  const ctx = vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', 'tools', 'i18n.js'), 'utf8'), ctx, { filename: 'i18n.js' });
  vm.runInContext(readTree('js/tools/i18n', { raw: true }), ctx, { filename: 'i18n-chunks.js' });
  return {
    tt: sb.TT,
    setLang(l) { sb.i18n = { lang: l }; },
  };
}

const DOMAINS = ['avinfo', 'audiocut', 'imgstitch', 'screenshotocr', 'ffmpegsetup'];

t('I1 五个新域都已定义且能取到英文', () => {
  /* 锁的是：域没写进表 —— 英文界面下这些工具整片中文。 */
  const { tt, setLang } = loader();
  setLang('en');
  /* 【示例必须取 render 里的 UI 文案，不能取 name/desc】
   * name/desc/keywords 是注册元数据，走 nameEn/descEn 那套双语机制，
   * 不经过 T()（否则注册表在 TT 就绪之前就读不到它们）。
   * 所以这里挑 render 里真实出现的文案。 */
  const samples = {
    avinfo: ['容器信息', 'Container'],
    audiocut: ['淡入', 'Fade in'],
    imgstitch: ['纵向拼接 ↓', 'Stitch vertically ↓'],
    screenshotocr: ['开始识别', 'Start OCR'],
    ffmpegsetup: ['一键下载安装', 'Download and install'],
  };
  for (const [dom, [zh, expect]] of Object.entries(samples)) {
    assert.strictEqual(tt(dom, zh), expect, dom + ' 的「' + zh + '」翻译错了');
  }
});

t('I2 中文模式原样返回字面量（零行为改动）', () => {
  /* 锁的是：中文模式也走查表 —— 表里中文写错会改掉中文界面。 */
  const { tt, setLang } = loader();
  setLang('zh');
  for (const dom of DOMAINS) {
    assert.strictEqual(tt(dom, '音视频信息查看'), '音视频信息查看',
      dom + ' 在中文模式下被改写了');
  }
});

t('I3 未翻译的条目回退中文（不是空白/undefined）', () => {
  /* 锁的是：查不到返回 undefined —— 界面出现空白或 "undefined"。 */
  const { tt, setLang } = loader();
  setLang('en');
  const out = tt('avinfo', '这条根本没翻译');
  assert.strictEqual(out, '这条根本没翻译', '未翻译条目没有回退中文，实际：' + JSON.stringify(out));
});

t('I4 未知域也不炸', () => {
  const { tt, setLang } = loader();
  setLang('en');
  assert.doesNotThrow(() => tt('no_such_domain', '中文'));
  assert.strictEqual(tt('no_such_domain', '中文'), '中文');
});

t('I5 表里没有"中文键对应中文值"的假翻译', () => {
  /* 锁的是：为了凑覆盖率把中文原样抄进英文值 —— 等于没翻，
   * 而且会让覆盖率统计失真（看起来 100%，实际还是中文）。 */
  for (const dom of DOMAINS) {
    const src = fs.readFileSync(path.join(ROOT, 'js', 'tools', 'i18n', dom + '.js'), 'utf8');
    /* 匹配 '中文': '中文' 这种（每个分域词典单独一个文件，直接扫全文） */
    const fakes = [...src.matchAll(/'([^']*[\u4e00-\u9fa5][^']*)':\s*'([^']*[\u4e00-\u9fa5][^']*)'/g)]
      .map((m) => m[1]);
    assert.deepStrictEqual(fakes, [], dom + ' 里有假翻译（中文值仍是中文）：' + fakes.join(' | '));
  }
});

t('I6 五个工具源码里真的用了 T() 且都标了 i18n: true', () => {
  /* 锁的是：只改了表没改源码（或反过来）—— 两边缺一边功能就不生效。 */
  const FILES = ['av-info', 'audio-cut', 'img-stitch', 'screenshot-ocr', 'ffmpeg-setup'];
  for (const f of FILES) {
    const src = fs.readFileSync(path.join(ROOT, 'js', 'tools', 'media', f + '.js'), 'utf8');
    /* 锁的是：i18n 表与源码调用点两边必须对齐 —— 表里有源码没用的
     * 是垃圾条目，源码用了表里没有的会在英文界面漏成中文。
     * 只能源码断言：要验的是「两边集合相等」这个全局事实。 */
    assert.ok(/i18n:\s*true/.test(src), f + ' 没有 i18n: true');
    /* 锁的是：i18n 表与源码调用点两边必须对齐 —— 表里有源码没用的
     * 是垃圾条目，源码用了表里没有的会在英文界面漏成中文。
     * 只能源码断言：要验的是「两边集合相等」这个全局事实。 */
    /* 锁的是：迁移只做了表面 —— 只把表建好、源码里没有取词函数，
     * 所有文案就仍是中文。这里只要求「有 T 且转发给 TT」；
     * 带插值的页面可以写成 (zh, vars)（R111 起 img-stitch / screenshot-ocr 如此）。 */
    assert.ok(/const T = \(zh(?:, vars)?\) => (?:\(typeof TT === 'function' \? )?TT\('/.test(src), f + ' 没有定义 T');
    /* 锁的是：迁移只做了表面 —— 文件标了 i18n: true、定义了 T，
     * 但实际几乎没把文案换过去（少于 5 处就等于没做）。 */
    const n = (src.match(/\bT\('/g) || []).length;
    assert.ok(n > 5, f + ' 只用了 ' + n + ' 处 T()，迁移不完整');
  }
});

t('I7 每个 T() 用到的原文都能在表里查到英文', () => {
  /* 锁的是：源码里写了 T('xxx') 但表里漏了 —— 英文界面下那一条仍是中文，
   * 而且不会有任何报错（静默回退）。这是最容易被漏的一类。 */
  const { setLang, tt } = loader();
  setLang('en');
  const FILES = ['av-info', 'audio-cut', 'img-stitch', 'screenshot-ocr', 'ffmpeg-setup'];
  /* 文件名 → 域名。**不能简单地把连字符换成下划线** ——
   * 测试工具（test-tool-i18n）的域名正则是 [a-z][a-z0-9-]*，不含下划线，
   * 所以域名统一用「去掉连字符」的形式。 */
  const DOMAIN_OF = {
    'av-info': 'avinfo',
    'audio-cut': 'audiocut',
    'img-stitch': 'imgstitch',
    'screenshot-ocr': 'screenshotocr',
    'ffmpeg-setup': 'ffmpegsetup',
  };
  const missing = [];
  /* 【必须做 JS 转义解码】源码里写的是 '可以这样做：\\n'（字面反斜杠+n），
   * 而 TOOL_TEXT 的键是 JS 求值后的真实换行。不做解码就会把
   * 「源码写的形式」和「求值后的键」比较，那永远对不上 ——
   * test-tool-i18n.js 里也有同样的 unescapeJs，原因是同一个。 */
  const unescapeJs = (t) => t.replace(/\\(.)/g, (mm, c) => {
    if (c === 'n') return '\n';
    if (c === 't') return '\t';
    if (c === 'r') return '\r';
    return c;
  });
  for (const f of FILES) {
    const raw = fs.readFileSync(path.join(ROOT, 'js', 'tools', 'media', f + '.js'), 'utf8');
    /* 【必须剥注释再扫】注释里常写 T('某文案') 作为说明（例如
     * 「用户看到的是 T('按钮点了没反应')」），那不是调用点。
     * 不剥的话会把它们当成"需要英文的文案"，逼着往表里加假条目。
     * test-tool-i18n.js 的 callSites 也是先 stripComments，原因相同。 */
    const src = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
    const dom = DOMAIN_OF[f];
    for (const m of src.matchAll(/\bT\('((?:(?!')[^\\]|\\.)*)'\)/g)) {
      const zh = unescapeJs(m[1]);
      /* 跳过注释里的示例 */
      if (zh === '中文原文') continue;
      const got = tt(dom, zh);
      if (got === zh) missing.push(f + ': ' + zh);
    }
  }
  assert.deepStrictEqual([...new Set(missing)], [],
    '这些文案没有英文（英文界面下会显示中文）：\n  ' + [...new Set(missing)].join('\n  '));
});

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
