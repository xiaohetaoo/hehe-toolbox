'use strict';
/* JSON 格式化扩展纯逻辑回归：YAML / TOML 互转、JSONPath 查询。 */
const assert = require('assert');
const { t, done } = require('./lib/harness');
const YAML = require('../lib/yaml-codec');
const TOML = require('../lib/toml-codec');
const JP = require('../lib/jsonpath');

t('YAML 解析基本映射与类型', () => {
  const got = YAML.parse('name: demo\ncount: 12\nratio: 1.5\nenabled: true\nempty: ~ # 注释\n');
  assert.deepStrictEqual(got, { name: 'demo', count: 12, ratio: 1.5, enabled: true, empty: null });
});
t('YAML 解析嵌套映射与序列', () => {
  const src = 'tools:\n  - JSON\n  - Base64\nconfig:\n  theme: blue\n  levels:\n    - 1\n    - 2\n';
  assert.deepStrictEqual(YAML.parse(src), { tools: ['JSON', 'Base64'], config: { theme: 'blue', levels: [1, 2] } });
});
t('YAML 解析序列中的映射与同缩进序列', () => {
  const src = 'items:\n- name: a\n  ok: true\n- name: b\n  ok: false\nlist:\n- x\n- y\n';
  assert.deepStrictEqual(YAML.parse(src), {
    items: [{ name: 'a', ok: true }, { name: 'b', ok: false }],
    list: ['x', 'y'],
  });
});
t('YAML 解析引号、流式结构与块标量', () => {
  const src = "a: 'it''s'\nb: \"line\\nnext\"\nc: [1, 2, 'x']\nd: {k: v, n: 3}\ntext: |-\n  hello\n  world\n";
  assert.deepStrictEqual(YAML.parse(src), {
    a: "it's", b: 'line\nnext', c: [1, 2, 'x'], d: { k: 'v', n: 3 }, text: 'hello\nworld',
  });
});
t('YAML 块标量保留空行、注释样内容与折叠段落', () => {
  const literal = 'a: |\n  # not comment\n  one\n\n  two\nb: 1\n';
  assert.deepStrictEqual(YAML.parse(literal), { a: '# not comment\none\n\ntwo\n', b: 1 });
  const folded = 't: >\n  line1\n  line2\n\n  para2\n';
  assert.deepStrictEqual(YAML.parse(folded), { t: 'line1 line2\npara2\n' });
  const keep = 'items:\n  - |+\n    x\n\n  - key: |\n      y\n  - z\n';
  assert.deepStrictEqual(YAML.parse(keep), { items: ['x\n\n', { key: 'y\n' }, 'z'] });
});

t('YAML 非法缩进抛出可读错误', () => {
  assert.throws(() => YAML.parse('a:\n   b: 1\n  c: 2\n'), /YAML/);
});
t('YAML 序列化再解析保持结构', () => {
  const value = { name: 'demo tool', nums: [1, 2], nested: { ok: true, list: ['a', 'b'] } };
  const text = YAML.stringify(value);
  assert.deepStrictEqual(YAML.parse(text), value);
});
t('YAML 顶层标量与数组里的空容器往返不丢数据', () => {
  for (const v of ['a b', 123, true, [{}], [[]], [{}, 1], { list: [{}] }]) {
    assert.deepStrictEqual(YAML.parse(YAML.stringify(v)), v, 'YAML 往返：' + JSON.stringify(v));
  }
});

t('TOML 解析标量、字符串与数组', () => {
  const src = '# demo\ntitle = "TOML"\nliteral = \'C:\\path\'\nnum = 1_000\nwhen = 2026-12-18\nflags = [true, false]\ninline = { a = 1, b = "x" }\n';
  assert.deepStrictEqual(TOML.parse(src), {
    title: 'TOML', literal: 'C:\\path', num: 1000, when: '2026-12-18',
    flags: [true, false], inline: { a: 1, b: 'x' },
  });
});
t('TOML 解析表、点号键与数组表', () => {
  const src = '[server]\nhost = "127.0.0.1"\nport = 8080\n[a.b]\nx = 1\n[[products]]\nname = "a"\n[[products]]\nname = "b"\n';
  assert.deepStrictEqual(TOML.parse(src), {
    server: { host: '127.0.0.1', port: 8080 }, a: { b: { x: 1 } },
    products: [{ name: 'a' }, { name: 'b' }],
  });
});
t('TOML 多行字符串与重复键错误', () => {
  assert.deepStrictEqual(TOML.parse('s = """\nhello\nworld"""\n'), { s: 'hello\nworld' });
  assert.deepStrictEqual(TOML.parse('s = """a""""\n'), { s: 'a"' });
  assert.throws(() => TOML.parse('a = 1\na = 2\n'), /重复/);
  for (const bad of ['a = "x" "y"\n', 'a = "x"y"\n', 'a = \'x\' \'y\'\n', 'a = """x""" """y"""\n']) {
    assert.throws(() => TOML.parse(bad), /TOML/, '非法字符串拼接应报错：' + bad);
  }
});
t('TOML 序列化再解析保持结构', () => {
  const value = { title: 'demo', server: { host: '127.0.0.1', port: 8080 }, items: [{ name: 'a' }, { name: 'b' }] };
  const text = TOML.stringify(value);
  assert.deepStrictEqual(TOML.parse(text), value);
});
t('TOML 顶层空表不会被序列化丢掉', () => {
  assert.deepStrictEqual(TOML.parse(TOML.stringify({ empty: {} })), { empty: {} });
  assert.deepStrictEqual(TOML.parse(TOML.stringify({ empty: {}, x: 1 })), { empty: {}, x: 1 });
});

const DOC = {
  store: {
    book: [
      { title: 'A', price: 10, tags: ['x', 'y'], author: { name: 'Ann' } },
      { title: 'B', price: 30, tags: ['y'], author: { name: 'Bob' } },
      { title: 'C', price: 20, tags: [], author: { name: 'Ann' } },
    ],
    bicycle: { color: 'red', price: 19.95 },
  },
};
t('JSONPath 基本路径、索引与通配', () => {
  assert.deepStrictEqual(JP.query(DOC, '$.store.bicycle.color'), ['red']);
  assert.deepStrictEqual(JP.query(DOC, '$.store.book[0].title'), ['A']);
  assert.deepStrictEqual(JP.query(DOC, '$.store.book[-1].title'), ['C']);
  assert.deepStrictEqual(JP.query(DOC, '$.store.book[*].price'), [10, 30, 20]);
  assert.deepStrictEqual(JP.query(DOC, '$..name'), ['Ann', 'Bob', 'Ann']);
});
t('JSONPath 切片与联合', () => {
  assert.deepStrictEqual(JP.query(DOC, '$.store.book[0:2].title'), ['A', 'B']);
  assert.deepStrictEqual(JP.query(DOC, '$.store.book[::-1].title'), ['C', 'B', 'A']);
  assert.deepStrictEqual(JP.query(DOC, "$.store.book[0,2].title"), ['A', 'C']);
  assert.deepStrictEqual(JP.query(DOC, "$['store']['bicycle']['color']"), ['red']);
});
t('JSONPath 过滤表达式与逻辑组合', () => {
  assert.deepStrictEqual(JP.query(DOC, '$.store.book[?(@.price < 25)].title'), ['A', 'C']);
  assert.deepStrictEqual(JP.query(DOC, '$.store.book[?(@.author.name == "Ann")].title'), ['A', 'C']);
  assert.deepStrictEqual(JP.query(DOC, '$.store.book[?(@.price >= 20 && @.tags.length > 0)].title'), ['B']);
  assert.deepStrictEqual(JP.query(DOC, '$.store.book[?(@.title =~ /^[AB]$/)].title'), ['A', 'B']);
  assert.deepStrictEqual(JP.query(['a', 'a', 'a'], '$[?(@ =~ /a/g)]'), ['a', 'a', 'a']);
});
t('JSONPath 非法路径抛错', () => {
  assert.throws(() => JP.query(DOC, 'store.book'), /必须以 \$ 开头/);
  assert.throws(() => JP.query(DOC, '$..'), /缺少键名/);
});

t('TOML 多行字符串、转义与引号边界', () => {
  assert.deepStrictEqual(TOML.parse('\uFEFFa = 1\r\nb = "x\\"y"\r\n'), { a: 1, b: 'x"y' });
  assert.strictEqual(TOML.parse('s = """a\\\n   b"""\n').s, 'ab');
  assert.strictEqual(TOML.parse('s = """a\\nb\\t\\r\\u0041\\U0001F600\\/"""\n').s, 'a\nb\t\rA😀/');
  assert.strictEqual(TOML.parse("s = '''\nline1\nline2'''\n").s, 'line1\nline2');
  assert.strictEqual(TOML.parse("s = '''a'''\n").s, 'a');
  assert.deepStrictEqual(TOML.parse('"a.b" = 1\n\'c d\' = 2\n"q\\"w" = 3\n"n\\t" = 4\n'),
    { 'a.b': 1, 'c d': 2, 'q"w': 3, 'n\t': 4 });
  assert.deepStrictEqual(TOML.parse('a = [\n  1, # c\n  2,\n]\nx = {}\ny = { a.b = 1, c = [1, 2] }\n'), {
    a: [1, 2], x: {}, y: { a: { b: 1 }, c: [1, 2] },
  });
  assert.deepStrictEqual(TOML.parse('[[fruits]]\nname = "apple"\n[fruits.physical]\ncolor = "red"\n[[fruits.varieties]]\nname = "red"\n'), {
    fruits: [{ name: 'apple', physical: { color: 'red' }, varieties: [{ name: 'red' }] }],
  });
  assert.deepStrictEqual(TOML.parse(''), {});
  assert.deepStrictEqual(TOML.parse('a = 1 # eof'), { a: 1 });
});

t('TOML 标量类型与格式覆盖', () => {
  const got = TOML.parse('a = +inf\nb = -inf\nc = nan\nd = 0xDEAD_beef\ne = 0o755\nf = 0b1010_0101\n'
    + 'g = -1_2.5_0e+2\nh = .5\ni = 1e3\nj = 07:30:00.5\nk = 2026-12-18T07:30:00+08:00\nl = true\nm = false\n');
  assert.strictEqual(got.a, Infinity);
  assert.strictEqual(got.b, -Infinity);
  assert.ok(Number.isNaN(got.c));
  assert.deepStrictEqual([
    got.d, got.e, got.f, got.g, got.h, got.i, got.j, got.k, got.l, got.m,
  ], [0xDEADBEEF, 0o755, 0b10100101, -1250, 0.5, 1000, '07:30:00.5', '2026-12-18T07:30:00+08:00', true, false]);
});

t('TOML 结构冲突、括号与值错误可读', () => {
  const bad = [
    ['a = 1\n[a]\nb = 2\n', /表与已有值冲突/],
    ['a = 1\n[[a]]\n', /数组表与已有值冲突/],
    ['a = "x"\n[a.b]\n', /表路径冲突/],
    ['a = []\n[a.b]\n', /数组表路径为空/],
    ['[[a]]\nb = 1\n[a]\n', /表与已有值冲突/],
    ['a = 1\na.b = 2\n', /路径与已有值冲突/],
  ];
  for (const [src, re] of bad.slice(0, 6)) assert.throws(() => TOML.parse(src), re, src);
  for (const src of ['a = 1]\n', 'a = }', 'a = 1]\n']) assert.throws(() => TOML.parse(src), /括号不配对/);
  const syntaxBad = [
    ['a = \n', /值缺失/], ['a\n', /缺少等号/], ['= 1\n', /键名为空/],
    ['a. = 1\n', /以点号结尾/], ['a b = 1\n', /多余字符/],
    ['a = "\\q"\n', /不支持的转义/], ['a = "\\u12"\n', /转义不完整/],
    ['a = "x\n', /没有闭合/], ["a = 'x\n", /没有闭合/], ['a = 1e999\n', /数字溢出/],
    ['a = [1, 2\n', /括号没有闭合/], ['a = { b = 1\n', /括号没有闭合/],
    ['a = { b }\n', /内联表缺少等号/], ['a = "x" "y"\n', /多余内容/],
    ['a = "x" y\n', /没有闭合/], ["a = 'it''s'\n", /多余内容/],
    ["a = '''x''' '''y'''\n", /多余内容/], ['a = 2026-13-99x\n', /无法识别/],
    ['a = [1, 2]]\n', /括号不配对/], ['a = 1\n[[a]\n', /数组表与已有值冲突|括号/],
    ['a = { "k = 1 }\n', /括号没有闭合/],
  ];
  for (const [src, re] of syntaxBad) assert.throws(() => TOML.parse(src), re, src);
});

t('TOML 序列化标量、内联表与顶层校验', () => {
  assert.throws(() => TOML.stringify(null), /顶层必须是对象/);
  assert.throws(() => TOML.stringify([1]), /顶层必须是对象/);
  assert.strictEqual(TOML.stringify({}), '');
  const src = { ok: true, n: null, u: undefined, arr: [1, 'a'], nan: NaN, pinf: Infinity, ninf: -Infinity,
    'sp ace': 'x', inline: { a: 1, b: { c: 2 } }, list: [[1, 2], { x: true }], tbl: { z: 1 } };
  const text = TOML.stringify(src);
  for (const line of ['ok = true', 'n = ""', 'u = ""', 'arr = [1, "a"]', 'nan = nan', 'pinf = inf', 'ninf = -inf',
    '"sp ace" = "x"', '[inline]', 'a = 1', '[inline.b]', 'c = 2', 'list = [[1, 2], { x = true }]', '[tbl]', 'z = 1']) {
    assert.ok(text.includes(line), '缺少行：' + line + '\n' + text);
  }
  assert.deepStrictEqual(TOML.parse(text), {
    ok: true, n: '', u: '', arr: [1, 'a'], nan: NaN, pinf: Infinity, ninf: -Infinity,
    'sp ace': 'x', inline: { a: 1, b: { c: 2 } }, list: [[1, 2], { x: true }], tbl: { z: 1 },
  });
});

t('JSONPath 通配、递归、对象过滤与越界', () => {
  const data = { a: { x: 1, y: [10, { x: 2 }] }, b: [{ x: 3 }, { x: 4 }], s: 'abc' };
  assert.deepStrictEqual(JP.query(data, '$.*').length, 3);
  assert.deepStrictEqual(JP.query(data, '$..*').length, 12);
  assert.deepStrictEqual(JP.query(data, '$..[0]'), [10, { x: 3 }]);
  assert.deepStrictEqual(JP.query(data, '$..x'), [1, 2, 3, 4]);
  assert.deepStrictEqual(JP.query(data, '$.a.y[*].x'), [2]);
  assert.deepStrictEqual(JP.query(data, '$.a.y.length'), [2]);
  assert.deepStrictEqual(JP.query(data, '$.b[9]'), []);
  assert.deepStrictEqual(JP.query(data, '$.b[-9]'), []);
  assert.deepStrictEqual(JP.query(data, '$.s.*'), []);
  assert.deepStrictEqual(JP.query(data, '$.s[0]'), []);
  assert.deepStrictEqual(JP.query(data, '$.none.x'), []);
  assert.deepStrictEqual(JP.query(data, '$ .a.y[1].x'), [2]);
  assert.deepStrictEqual(JP.query(data, "$.a['y'][1]['x']"), [2]);
  assert.deepStrictEqual(JP.query({ 'a,b': 1, c: 2 }, "$['a,b','c']"), [1, 2]);
  assert.deepStrictEqual(JP.query({ 'a\nb\t\rAq': 7 }, "$['a\\nb\\t\\r\\u0041\\q']"), [7]);
  assert.deepStrictEqual(JP.query({ a: 1, b: 2 }, '$[?(@ > 1)]'), [2]);
  assert.deepStrictEqual(JP.query([{ x: 1 }, 'str', null, [5]], '$[?(@.x)]'), [{ x: 1 }]);
  assert.deepStrictEqual(JP.query('plain', '$[?(@)]'), []);
});

t('JSONPath 切片边界与错误', () => {
  const arr = [0, 1, 2, 3, 4];
  assert.deepStrictEqual(JP.query(arr, '$[1:]'), [1, 2, 3, 4]);
  assert.deepStrictEqual(JP.query(arr, '$[:2]'), [0, 1]);
  assert.deepStrictEqual(JP.query(arr, '$[::2]'), [0, 2, 4]);
  assert.deepStrictEqual(JP.query(arr, '$[::-2]'), [4, 2, 0]);
  assert.deepStrictEqual(JP.query(arr, '$[-2:]'), [3, 4]);
  assert.deepStrictEqual(JP.query(arr, '$[:-1]'), [0, 1, 2, 3]);
  assert.deepStrictEqual(JP.query(arr, '$[1:4:2]'), [1, 3]);
  assert.deepStrictEqual(JP.query(arr, '$[-9:9]'), [0, 1, 2, 3, 4]);
  assert.deepStrictEqual(JP.query({ a: 1 }, '$[1:2]'), []);
  assert.throws(() => JP.query(arr, '$[1:2:3:4]'), /切片格式错误/);
  assert.throws(() => JP.query(arr, '$[::0]'), /步长不能为 0/);
  assert.throws(() => JP.query(arr, '$[a:b]'), /必须是整数/);
  assert.throws(() => JP.compile(''), /不能为空/);
  assert.throws(() => JP.compile('   '), /不能为空/);
  assert.throws(() => JP.compile('$a'), /无法识别/);
  assert.throws(() => JP.compile('$.'), /缺少键名/);
  assert.throws(() => JP.compile('$.a.'), /缺少键名/);
  assert.throws(() => JP.compile('$[0'), /方括号没有闭合/);
  assert.throws(() => JP.compile('$[]'), /空方括号/);
  assert.throws(() => JP.compile('$["a" b]'), /多余字符/);
  assert.throws(() => JP.compile("$['abc]"), /方括号没有闭合/);
  assert.throws(() => JP.compile("$['\\u12']"), /转义不完整/);
});

t('JSONPath 过滤逻辑、根引用与正则边界', () => {
  const rows = [
    { v: 1, a: [1], ok: true, name: 'a1' },
    { v: 2, a: [], ok: false, name: 'b' },
    { v: 3, a: [1, 2], ok: true, name: 'c3' },
  ];
  assert.deepStrictEqual(JP.query(rows, '$[?(@.ok)].name'), ['a1', 'c3']);
  assert.deepStrictEqual(JP.query(rows, '$[?(!@.ok)].name'), ['b']);
  assert.deepStrictEqual(JP.query(rows, '$[?(@.a)].name'), ['a1', 'c3']);
  assert.deepStrictEqual(JP.query(rows, '$[?(@.v == 1 || @.v == 3)].name'), ['a1', 'c3']);
  assert.deepStrictEqual(JP.query(rows, '$[?((@.v >= 2 && @.v < 3))].name'), ['b']);
  assert.deepStrictEqual(JP.query(rows, '$[?((@.v == 1 || @.v == 2) && @.ok)].name'), ['a1']);
  assert.deepStrictEqual(JP.query(rows, '$[?(@.name !~ /^[a-c]\\d$/)].name'), ['b']);
  assert.deepStrictEqual(JP.query(rows, '$[?(@.name != "a1" && @.v <= 3 && @.v > 1)].name'), ['b', 'c3']);
  assert.deepStrictEqual(JP.query(rows, '$[?(@.name == "b" && @.v == 2.0)].name'), ['b']);
  assert.deepStrictEqual(JP.query({ limit: 2, rows }, '$..[?(@.v <= $.limit)].v'), [1, 2]);
  assert.deepStrictEqual(JP.query([{ s: 'a1' }, { s: 'b' }], '$[?(@.s =~ /\\d$/)].s'), ['a1']);
  assert.deepStrictEqual(JP.query([{ k: true }, { k: false }, { k: null }], '$[?(@.k == false)].k'), [false]);
  assert.deepStrictEqual(JP.query([{ k: true }, { k: false }, { k: null }], '$[?(@.k == null)].k'), [null]);
  assert.throws(() => JP.compile('$[?()]'), /过滤表达式为空/);
  assert.throws(() => JP.compile('$[?(@.v >)]'), /缺少操作数/);
  assert.throws(() => JP.compile('$[?(@.s =~ /abc)]'), /缺少结束斜杠/);
  assert.throws(() => JP.compile('$[?(@.s =~ /)]'), /无法识别的值/);
  assert.throws(() => JP.compile('$[?(foo)]'), /无法识别的值/);
});

t('YAML 引号转义、流式结构与错误分支', () => {
  assert.deepStrictEqual(YAML.parse('a: "x\\u0041\\x42\\n\\t\\\"\\\\\\/" # tail\nb: \'it\'\'s # not comment\'\n'),
    { a: 'xAB\n\t"\\/', b: "it's # not comment" });
  assert.deepStrictEqual(YAML.parse('{ "a,b": 1, c: "x:y", d: [1, { e: true }] } # c\n'), {
    'a,b': 1, c: 'x:y', d: [1, { e: true }],
  });
  assert.deepStrictEqual(YAML.parse('k: "a,b: c" # c\n'), { k: 'a,b: c' });
  for (const bad of ['a: "\\u12"\n', 'a: "\\x4"\n', 'a: "\\q"\n']) {
    assert.throws(() => YAML.parse(bad), /YAML/, bad);
  }
  assert.throws(() => YAML.parse('a: ["x, y]\n'), /引号没有闭合/);
  assert.throws(() => YAML.parse('a: [1, ] 2]\n'), /括号没有配对/);
  assert.throws(() => YAML.parse('a: { b }\n'), /流式对象缺少冒号/);
  assert.throws(() => YAML.parse('a: { : 1 }\n'), /流式对象键名为空/);
  assert.throws(() => YAML.parse('  a: 1\n'), /顶层不能以缩进开头/);
  assert.throws(() => YAML.parse('a:\n\tb: 1\n'), /Tab/);
  assert.throws(() => YAML.parse('a: 1\nb\n'), /映射缺少冒号/);
  assert.throws(() => YAML.parse(': 1\n'), /映射键名为空/);
  assert.throws(() => YAML.parse('a: 1\n  b: 2\n'), /YAML/);
});

t('YAML 标量边界、空值、序列与文档标记', () => {
  assert.strictEqual(YAML.parse(''), null);
  assert.deepStrictEqual(YAML.parse('---\n# c\n...\n'), null);
  const got = YAML.parse('a:\nb: 1\nc:\n- x\n- y\nd: -\ne: 9007199254740993\nf: 1e999\ng: .5\nh: +0\ni: -\nj: no\nk: YES\nl: off\n');
  assert.deepStrictEqual(got, {
    a: null, b: 1, c: ['x', 'y'], d: '-', e: '9007199254740993', f: '1e999', g: 0.5, h: 0, i: '-', j: false, k: true, l: 'off',
  });
  assert.deepStrictEqual(YAML.parse('-\n- b\n-\n  nested: 1\n- >\n  f1\n  f2\n'), [null, 'b', { nested: 1 }, 'f1 f2\n']);
  assert.deepStrictEqual(YAML.parse('a: |+\n\n\nb: 1\n'), { a: '\n\n', b: 1 });
  assert.deepStrictEqual(YAML.parse('t: >-\n\n  x\n'), { t: '\nx' });
  assert.deepStrictEqual(YAML.parse('t: >\n  first\n\n  second\n'), { t: 'first\nsecond\n' });
  assert.throws(() => YAML.parse('|\na\n'), /无法归属/);
});

t('YAML 序列化字符串引用与顶层标量', () => {
  assert.strictEqual(YAML.stringify('hello world'), 'hello world\n');
  assert.strictEqual(YAML.stringify(''), '""\n');
  assert.strictEqual(YAML.stringify('a:b'), '"a:b"\n');
  assert.strictEqual(YAML.stringify('true'), '"true"\n');
  assert.strictEqual(YAML.stringify('1abc'), '"1abc"\n');
  assert.strictEqual(YAML.stringify('中文'), '"中文"\n');
  assert.strictEqual(YAML.stringify(Infinity), 'null\n');
  assert.strictEqual(YAML.stringify(undefined), 'null\n');
  const v = { a: 'line1\nline2', b: ' pad ', c: 1, d: [], e: {}, 'k:1': [1, [], {}], nested: { x: [[1]] } };
  assert.deepStrictEqual(YAML.parse(YAML.stringify(v)), v);
  assert.ok(YAML.stringify({ a: { b: 1 } }, 4).includes('    b: 1'));
  assert.ok(YAML.stringify({ a: { b: 1 } }, 0).includes('  b: 1'));
  assert.strictEqual(YAML.stringify([]), '[]\n');
  assert.strictEqual(YAML.stringify({}), '{}\n');
});
t('JSONPath 预编译、无引号键与嵌套联合解析', () => {
  const toks = JP.compile('$.a');
  assert.deepStrictEqual(JP.query({ a: 1 }, toks), [1]);
  assert.deepStrictEqual(JP.query({ foo: 1 }, '$[foo]'), [1]);
  assert.deepStrictEqual(JP.query({ '[1]': 'x' }, '$[0,[1]]'), ['x']);
  assert.throws(() => JP.compile(null), /不能为空/);
  assert.deepStrictEqual(JP.query({ a: 1 }, [{ type: 'bogus' }]), []);
  assert.deepStrictEqual(JP.query([{ v: 1 }, { v: 2 }], [{
    type: 'filter',
    expr: {
      type: 'cmp', op: '>=',
      left: { type: 'path', root: '@', tokens: [{ type: 'key', name: 'v' }] },
      right: { type: 'literal', value: 2 },
    },
  }]), [{ v: 2 }]);
});

t('JSONPath 过滤引号转义、单引号、非正则匹配与括号扫描', () => {
  const data = [
    { name: 'a1', v: 1, s: 'a\\b', ok: true },
    { name: 'b', v: 2, s: '', ok: false },
    { name: 'c3', v: 3 },
  ];
  assert.deepStrictEqual(JP.query(data, "$[?(@['name'] == 'a1')].v"), [1]);
  assert.deepStrictEqual(JP.query(data, "$[?(@['na\\'me'] == 'x')]"), []);
  assert.deepStrictEqual(JP.query(data, '$[?(@.s == "a\\\\b" || @.v == 3)].name'), ['a1', 'c3']);
  assert.deepStrictEqual(JP.query(data, '$[?((@.s == "a\\\\b" && @.ok))].name'), ['a1']);
  assert.deepStrictEqual(JP.query(data, '$[?((@.v == 1) && (@.ok))].name'), ['a1']);
  assert.deepStrictEqual(JP.query(data, '$[?(@.s =~ /^$/)].name'), ['b', 'c3']);
  assert.deepStrictEqual(JP.query(data, '$[?(@.s =~ "a1")].name'), []);
  assert.throws(() => JP.compile('$[?(foo(@.v) == 1)]'), /无法识别的值/);
});
done();