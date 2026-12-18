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

done();