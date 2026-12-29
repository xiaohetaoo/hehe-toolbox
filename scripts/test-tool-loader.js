'use strict';
const { t, done } = require('./lib/harness');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const helper = require('./lib/tool-manifest-helper');

const ROOT = path.join(__dirname, '..');
const INDEX_SCRIPTS = helper.indexScripts();

function makeLoader(lang) {
  const appended = [];
  const fail = new Set();
  const doc = {
    createElement() { return { src: '', onload: null, onerror: null, parentNode: doc.head }; },
    head: {
      removeChild(s) { s.parentNode = null; },
      appendChild(s) {
        appended.push(s.src);
        queueMicrotask(() => {
          if (fail.has(s.src + '#' + appended.filter((x) => x === s.src).length)) {
            if (s.onerror) s.onerror();
          } else if (s.onload) s.onload();
        });
      },
    },
  };
  return { loader: helper.loadToolLoader(doc, { i18n: { lang: lang || 'zh' } }), appended, fail };
}

t('TL1 index.html 不再静态加载工具脚本，只引入清单与按需加载器', () => {
  const tools = INDEX_SCRIPTS.filter((x) => x.startsWith('js/tools/'));
  assert.deepStrictEqual(tools, ['js/tools/i18n.js']);
  /* 锁的是：清单或加载器脚本标签被漏引入——懒加载后工具一个都注册不上。 */
  assert.ok(INDEX_SCRIPTS.includes('js/tool-manifest.js'));
  assert.ok(INDEX_SCRIPTS.includes('js/tool-loader.js'));
  assert.ok(INDEX_SCRIPTS.indexOf('js/tool-manifest.js') < INDEX_SCRIPTS.indexOf('js/registry.js'));
  assert.ok(INDEX_SCRIPTS.indexOf('js/tools/i18n.js') < INDEX_SCRIPTS.indexOf('js/tool-loader.js'));
});

t('TL2 清单与源码元数据一致（生成器 --check）', () => {
  const out = execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'gen-tool-manifest.js'), '--check'], { encoding: 'utf8' });
  assert.ok(/tool-manifest 与源码一致/.test(out), out);
  const list = helper.loadManifest();
  assert.ok(list.length >= 100);
  for (const x of list) {
    assert.ok(fs.existsSync(path.join(ROOT, x.file)), '清单里的文件不存在：' + x.file);
    for (const k of ['id', 'name', 'nameEn', 'module', 'icon', 'desc', 'descEn']) {
      assert.ok(typeof x[k] === 'string' && x[k], x.id + ' 缺少 ' + k);
    }
    assert.ok(Array.isArray(x.keywords), x.id + ' 缺少 keywords');
  }
});

t('TL3 跨文件依赖由加载器声明：媒体先 shared，归档/正则先 archive-tools/regex-worker', () => {
  const { loader } = makeLoader();
  assert.deepStrictEqual([...loader.depsFor('js/tools/media/img-batch.js')], ['js/tools/media/shared.js']);
  assert.deepStrictEqual([...loader.depsFor('js/tools/target-size.js')], ['js/tools/media/shared.js', 'lib/ts-sniff.js']);
  assert.deepStrictEqual([...loader.depsFor('js/tools/file-tools.js')], ['js/tools/archive-tools.js', 'lib/regex-worker.js', 'lib/dedupe-delete.js', 'lib/csv-table.js', 'lib/file-tools-util.js', 'lib/exif.js', 'lib/fail-text.js']);
  assert.deepStrictEqual([...loader.depsFor('js/tools/file-unlock.js')], ['js/tools/archive-tools.js']);
  assert.deepStrictEqual([...loader.depsFor('js/tools/json-regex.js')], ['lib/regex-worker.js', 'lib/yaml-codec.js', 'lib/toml-codec.js', 'lib/jsonpath.js', 'lib/csv-table.js', 'js/ui-pane.js']);
  assert.deepStrictEqual([...loader.depsFor('js/tools/jwt-debug.js')], ['lib/jwt-debug.js', 'js/ui-pane.js']);
  assert.deepStrictEqual([...loader.depsFor('js/tools/office.js')], ['lib/time-stamp.js', 'lib/pdf-range.js']);
  assert.deepStrictEqual([...loader.depsFor('js/tools/media/shared.js')], []);
  assert.deepStrictEqual([...loader.depsFor('js/tools/qr.js')], []);
  /* R318：工具专属纯逻辑模块改为随工具加载，不再占首屏解析。 */
  assert.deepStrictEqual([...loader.depsFor('js/tools/sys-tools.js')],
    ['lib/startup-advice.js', 'lib/autostart-extra.js', 'lib/op-journal.js', 'js/op-journal.js', 'lib/sys-format.js']);
  assert.deepStrictEqual([...loader.depsFor('js/tools/festival.js')], ['lib/holidays.js']);
  assert.strictEqual(loader.dictFor('js/tools/qr.js'), '', '中文模式不应加载工具词典');
  const en = makeLoader('en');
  assert.strictEqual(en.loader.dictFor('js/tools/qr.js'), 'js/tools/i18n/qr.js');
  assert.strictEqual(Object.keys(en.loader.DOMAIN_FOR_FILE).length, 60, '工具脚本与词典域映射不完整');
  assert.strictEqual(en.loader.dictFor('js/tools/local-notes.js'), 'js/tools/i18n/texttools.js');
  assert.strictEqual(en.loader.dictFor('js/tools/office-text.js'), 'js/tools/i18n/office.js');
  assert.strictEqual(en.loader.dictFor('js/tools/dev-color.js'), 'js/tools/i18n/dev.js');
  assert.strictEqual(en.loader.dictFor('js/tools/net-extra.js'), 'js/tools/i18n/nettools.js');
  assert.strictEqual(en.loader.dictFor('js/tools/file-search.js'), 'js/tools/i18n/filetools.js');
  assert.strictEqual(en.loader.dictFor('js/tools/sys-extra.js'), 'js/tools/i18n/systools.js');
  assert.deepStrictEqual([...loader.depsFor('js/tools/local-notes.js')], ['lib/safe-name.js']);
});

t('TL4 按需加载顺序正确，同一脚本并发只注入一次', async () => {
  const { loader, appended } = makeLoader();
  await Promise.all([
    loader.ensure('js/tools/media/img-batch.js'),
    loader.ensure('js/tools/media/img-batch.js'),
  ]);
  assert.deepStrictEqual(appended, ['lib/ui-table.js', 'js/tools/media/shared.js', 'js/tools/media/img-batch.js']);
  await loader.ensure('js/tools/media/shared.js');
  assert.deepStrictEqual(appended, ['lib/ui-table.js', 'js/tools/media/shared.js', 'js/tools/media/img-batch.js']);
});

t('TL5 加载失败会清掉记录，下一次可以重试', async () => {
  const { loader, appended, fail } = makeLoader();
  fail.add('js/tools/file-tools.js#1');
  await assert.rejects(() => loader.ensure('js/tools/file-tools.js'), /工具脚本加载失败/);
  assert.deepStrictEqual(appended, ['lib/ui-table.js', 'js/tools/archive-tools.js', 'lib/regex-worker.js', 'lib/dedupe-delete.js', 'lib/csv-table.js', 'lib/file-tools-util.js', 'lib/exif.js', 'lib/fail-text.js', 'js/tools/file-tools.js']);
  await loader.ensure('js/tools/file-tools.js');
  assert.deepStrictEqual(appended, ['lib/ui-table.js', 'js/tools/archive-tools.js', 'lib/regex-worker.js', 'lib/dedupe-delete.js', 'lib/csv-table.js', 'lib/file-tools-util.js', 'lib/exif.js', 'lib/fail-text.js', 'js/tools/file-tools.js', 'js/tools/file-tools.js']);
});

t('TL6 英文模式按需加载对应词典，中文模式不加载', async () => {
  const zh = makeLoader('zh');
  await zh.loader.ensure('js/tools/qr.js');
  assert.deepStrictEqual(zh.appended, ['lib/ui-table.js', 'js/tools/qr.js']);
  const en = makeLoader('en');
  await en.loader.ensure('js/tools/qr.js');
  assert.deepStrictEqual(en.appended, ['lib/ui-table.js', 'js/tools/i18n/qr.js', 'js/tools/qr.js']);
  /* 主脚本已加载后切语言再 ensure：只补词典，不重复注入主脚本。 */
  en.appended.length = 0;
  await en.loader.ensure('js/tools/qr.js');
  assert.deepStrictEqual(en.appended, []);
});

done();