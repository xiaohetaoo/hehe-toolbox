'use strict';
/* 反馈诊断文本：三段硬要求逐条验。
 *
 * ============ 锁的是什么 ============
 * 这段文本会被用户复制走、贴到公开的地方。三类错误都很具体：
 *   ① 缺项写成 undefined / null —— 收到报告的人只能猜；
 *   ② 带上了用户名或主机名 —— 用户不知道自己在公开住址；
 *   ③ 英文界面下拼出中文（或反过来）—— 维护者看不懂。
 * 所以这里不验「排得好看」，只验这三条 + 路径脱敏。
 */
const assert = require('assert');
const { t, done } = require('./lib/harness');
const D = require('../lib/diag-report');

const FULL = {
  lang: 'zh',
  now: new Date(2026, 11, 14, 21, 3, 0),
  version: '0.12.0',
  platform: 'win32',
  electron: '33.2.1',
  node: '20.18.1',
  chrome: '130.0.6723.58',
  uiLang: 'zh',
  engines: { ffmpeg: true, office: false },
  apps: { ready: 12, total: 22 },
  crash: { lastSessionCrashed: true, count: 2, latest: { name: 'main-2026-12-13.log', mtime: 0 } },
  type: 'bug',
  desc: '点了开始压缩没反应',
};

t('DR1 完整输入：字段都在，且不含 undefined/null', () => {
  const s = D.buildReport(FULL);
  assert.ok(/0\.12\.0/.test(s), '缺版本号');
  assert.ok(/win32/.test(s), '缺平台');
  assert.ok(/FFmpeg/.test(s) && /Office/.test(s), '缺引擎行');
  assert.ok(/12\/22/.test(s), '缺软件库计数');
  assert.ok(/点了开始压缩没反应/.test(s), '缺用户描述');
  assert.ok(!/undefined|null|NaN/.test(s), '报告里出现了 undefined/null/NaN：\n' + s);
});

t('DR2 空输入：全部字段落成「未知」而不是空或 undefined', () => {
  const s = D.buildReport({ now: new Date(2026, 0, 2, 3, 4, 0) });
  assert.ok(!/undefined|null|NaN/.test(s), '空输入时出现了 undefined/null/NaN：\n' + s);
  assert.ok(/未知/.test(s), '空输入应该有「未知」占位');
  assert.ok(/2026-01-02 03:04/.test(s), '时间戳格式不对：\n' + s);
  /* 描述为空时给一句明确的占位，而不是留白让人以为截断了。 */
  assert.ok(/（未填写）/.test(s), '空描述应写成「（未填写）」');
});

t('DR3 英文报告里没有中文（除用户自己写的描述）', () => {
  const s = D.buildReport(Object.assign({}, FULL, { lang: 'en', uiLang: 'en', desc: 'nothing happened' }));
  const lines = s.split('\n').filter((ln) => !/nothing happened/.test(ln));
  assert.ok(!/[\u4e00-\u9fff]/.test(lines.join('\n')), '英文报告里混进了中文：\n' + s);
  assert.ok(/Version/.test(s) && /Engines/.test(s), '英文标签缺失');
});

t('DR4 路径脱敏：Windows 与 macOS 的账户名都替换掉', () => {
  assert.strictEqual(D.redactPath('C:\\Users\\张三\\AppData\\Roaming\\hehe'), 'C:\\Users\\%USER%\\AppData\\Roaming\\hehe');
  assert.strictEqual(D.redactPath('D:\\Users\\bob\\x'), 'D:\\Users\\%USER%\\x');
  assert.strictEqual(D.redactPath('/Users/alice/Library/Application Support/hehe'), '/Users/%USER%/Library/Application Support/hehe');
  assert.strictEqual(D.redactPath('/home/carol/.config/hehe'), '/home/%USER%/.config/hehe');
  /* 本来就不含用户目录的路径原样保留（诊断需要知道文件在哪个盘） */
  assert.strictEqual(D.redactPath('D:\\zcode\\hehe'), 'D:\\zcode\\hehe');
  assert.strictEqual(D.redactPath(''), '');
  assert.strictEqual(D.redactPath(null), '');
});

t('DR5 崩溃行：有日志说有、没日志说没有，两种语言都不空', () => {
  const zhYes = D.buildReport(FULL);
  assert.ok(/上次会话异常退出/.test(zhYes), '应说明上次异常退出');
  assert.ok(/2 份日志/.test(zhYes), '应给出日志份数');
  const zhNo = D.buildReport(Object.assign({}, FULL, { crash: null }));
  assert.ok(/最近没有崩溃记录/.test(zhNo), '没有崩溃时应说明');
  const enNo = D.buildReport(Object.assign({}, FULL, { lang: 'en', crash: { count: 0 } }));
  assert.ok(/No recent crash log/.test(enNo));
});

t('DR6 引擎三态：true→已就绪 / false→未就绪 / null→未知', () => {
  const s = D.buildReport(Object.assign({}, FULL, { engines: { ffmpeg: true, office: null } }));
  assert.ok(/FFmpeg 已就绪/.test(s), 'ffmpeg=true 应为已就绪');
  assert.ok(/Office 未知/.test(s), 'office=null 应为未知');
  const s2 = D.buildReport(Object.assign({}, FULL, { engines: { ffmpeg: false, office: true } }));
  assert.ok(/FFmpeg 未就绪/.test(s2) && /Office 已就绪/.test(s2));
});

t('DR7 类型映射：四种类型都有自己的标签，未知值回退「其他」', () => {
  const zh = D.textOf('zh').types;
  assert.deepStrictEqual(Object.keys(zh), ['bug', 'ui', 'idea', 'other']);
  for (const [id, label] of Object.entries(zh)) {
    assert.ok(D.buildReport(Object.assign({}, FULL, { type: id })).indexOf(label) >= 0, id + ' 的类型标签没出现');
  }
  assert.ok(/其他/.test(D.buildReport(Object.assign({}, FULL, { type: 'nonsense' }))));
});

done();