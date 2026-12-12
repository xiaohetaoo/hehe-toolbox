'use strict';
/* 依赖安装页的数据目录守卫。
 *
 * ============ 锁的是哪几类事故 ============
 *   ① 依赖清单引用一个不存在的 appId —— 卡片会出现「安装 undefined」，点下去必失败；
 *   ② 压缩包备选里漏了 360压缩 / Bandizip —— 设置页看起来支持，实际不给选择；
 *   ③ 目录被调用方改坏 —— items() 返回的是浅拷贝，页面排序不会污染下一次绘制；
 *   ④ 新软件没有官网或体积文案 —— 依赖卡会露出一块空白，用户不知道点哪里。
 */
const assert = require('assert');

const { t, done } = require('./lib/harness');
const DC = require('../lib/dependency-catalog.js');
const AppCatalog = require('../lib/app-catalog.js');
const FileKind = require('../lib/file-kind.js');
const SuperDropPrefs = require('../lib/super-drop-prefs.js');

t('DC1 依赖目录包含核心引擎与可选软件，且 id 唯一', () => {
  const items = DC.items();
  assert.ok(items.length >= 8, '依赖项太少，可能被误删：' + items.length);
  const ids = items.map((x) => x.id);
  assert.strictEqual(new Set(ids).size, ids.length, '依赖 id 重复：' + ids.join(','));
  for (const need of ['ffmpeg', '7zip', 'libreoffice', 'wps', 'bandizip', '360zip']) {
    assert.ok(ids.indexOf(need) !== -1, '缺少依赖项：' + need);
  }
  assert.deepStrictEqual(DC.core().map((x) => x.id),
    ['ffmpeg', 'libreoffice'], '核心依赖顺序/内容不对');
  assert.ok(DC.optional().some((x) => x.id === '7zip'), '7-Zip 只用于图形查看，应放在可选增强里');
  assert.ok(DC.optional().some((x) => x.id === '360zip'), '360压缩应在可选增强里');
});

t('DC2 每个 appId 都能在推荐目录里找到，字段完整', () => {
  /* 锁的是：依赖页引用了不存在的 appId。设置页点安装时才会炸，
   * 而那时用户已经相信这个按钮能用了。 */
  for (const item of DC.items()) {
    assert.ok(item.nameZh || item.appId, item.id + ' 缺显示名');
    assert.ok(item.noteZh && item.noteEn, item.id + ' 缺双语用途说明');
    if (item.appId) {
      const app = AppCatalog.get(item.appId);
      assert.ok(app, item.id + ' 指向不存在的软件：' + item.appId);
      assert.ok(app.nameZh && app.nameEn, item.appId + ' 缺中英文名');
      assert.ok(app.officialUrl && /^https?:\/\//.test(app.officialUrl),
        item.appId + ' 官网必须是 http(s)：' + app.officialUrl);
      assert.ok(app.wingetId || app.builtin, item.appId + ' 既不能安装也不是系统自带');
    } else {
      assert.ok(item.officialUrl && /^https?:\/\//.test(item.officialUrl),
        item.id + ' 官网必须是 http(s)：' + item.officialUrl);
    }
  }
});

t('DC3 360压缩登记了 winget、官网和固定探测路径', () => {
  const app = AppCatalog.get('360zip');
  assert.ok(app, '推荐目录缺少 360zip');
  assert.strictEqual(app.wingetId, '360.360Zip', 'winget 包标识不对，一键安装会找不到包');
  assert.ok(/^https?:\/\//.test(app.officialUrl), '360压缩缺官网');
  assert.ok(Array.isArray(app.paths) && app.paths.length > 0, '360压缩缺固定探测路径');
  assert.ok(AppCatalog.appPathsOf('360zip').indexOf('360zip.exe') !== -1,
    'APP_PATHS 没登记 360zip.exe，App Paths 探测会漏');
});

t('DC4 压缩包备选包含 Bandizip 与 360压缩，主按钮仍是解压', () => {
  const archive = FileKind.kindOf('a.zip');
  assert.strictEqual(archive.id, 'archive', '缺少 archive 类型');
  assert.ok(archive.altApps.indexOf('bandizip') !== -1, '压缩包备选漏了 Bandizip');
  assert.ok(archive.altApps.indexOf('360zip') !== -1, '压缩包备选漏了 360压缩');
  assert.strictEqual(SuperDropPrefs.canChoose(archive), false,
    '压缩包主按钮必须固定为解压，不能被第三方软件替换');
  const ids = SuperDropPrefs.appIds(archive);
  assert.ok(ids.indexOf('bandizip') !== -1 && ids.indexOf('360zip') !== -1,
    '设置页拿不到压缩包备选：' + ids.join(','));
});

t('DC5 items() 返回副本，调用方排序不会污染目录', () => {
  const first = DC.items();
  first.reverse();
  first[0].noteZh = '被改坏';
  const second = DC.items();
  assert.notStrictEqual(second[0].noteZh, '被改坏', 'items() 返回了可被外部修改的同一对象');
  assert.strictEqual(DC.byId('ffmpeg').id, 'ffmpeg');
  assert.strictEqual(DC.byId('不存在'), null);
});

done();
