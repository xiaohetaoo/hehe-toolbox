'use strict';
/* lib/err-human.js 的行为测试。
 *
 * 锁的是：【用户看到的是人话，不是系统原文】
 * 这一层没有行为断言就没意义 —— 纯逻辑模块，测的就是输入到输出的映射。
 */
const assert = require('assert');
const H = require('../lib/err-human');

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

/* ---- 1. 真实出现过的原文必须被认出来 ---- */
t('E1 关机计划不存在（1116）翻成"本来就没有计划"', () => {
  const h = H.humanize({ code: 1116, stderr: 'Unable to abort the system shutdown because no shutdown was in progress.' });
  assert.strictEqual(h.code, 'SHUTDOWN_NO_PLAN');
  assert.ok(h.matched);
  assert.ok(/没有排定|没有.*计划/.test(h.message), '实际：' + h.message);
  assert.ok(h.advice.length > 0, '必须给下一步建议');
});

t('E2 已有计划（1190）翻成"已经排了一个"', () => {
  const h = H.humanize(new Error('A system shutdown has already been scheduled. (1190)'));
  assert.strictEqual(h.code, 'SHUTDOWN_DENIED');
});

t('E3 Restart Manager 错误码 29 给出可操作的替代方案', () => {
  const h = H.humanize(new Error('Restart Manager 查询失败（错误码 29）'));
  assert.strictEqual(h.code, 'RM_UNAVAILABLE');
  /* 这条的关键是**不装死**：告诉用户去资源监视器，而不是"查询失败" */
  assert.ok(/资源监视器|Resource Monitor/.test(h.advice), '实际建议：' + h.advice);
});

t('E4 EPERM / 拒绝访问 归到权限类', () => {
  for (const e of [{ code: 'EPERM', message: 'operation not permitted' },
                   new Error('拒绝访问。'),
                   new Error('Access is denied.')]) {
    const h = H.humanize(e);
    assert.strictEqual(h.code, 'ACCESS_DENIED', '输入 ' + JSON.stringify(e) + ' 得到 ' + h.code);
  }
});

t('E5 文件被占用（EBUSY）→ 指向文件占用解锁', () => {
  const h = H.humanize({ code: 'EBUSY', message: 'resource busy or locked' });
  assert.strictEqual(h.code, 'FILE_IN_USE');
  assert.ok(/占用解锁|File Unlock/.test(h.advice), '实际：' + h.advice);
});

t('E6 找不到文件（ENOENT）', () => {
  const h = H.humanize({ code: 'ENOENT', message: 'no such file or directory' });
  assert.strictEqual(h.code, 'FILE_NOT_FOUND');
});

t('E7 磁盘满（ENOSPC）', () => {
  const h = H.humanize({ code: 'ENOSPC' });
  assert.strictEqual(h.code, 'DISK_FULL');
});

t('E8 超时与连不上要区分开', () => {
  assert.strictEqual(H.humanize({ code: 'ETIMEDOUT' }).code, 'NET_TIMEOUT');
  assert.strictEqual(H.humanize({ code: 'ENOTFOUND' }).code, 'NET_UNREACHABLE');
  assert.strictEqual(H.humanize({ code: 'ECONNREFUSED' }).code, 'NET_RESET');
});

t('E9 ffmpeg 缺失 → 指向 FFmpeg 安装页', () => {
  const h = H.humanize(new Error('spawn ffmpeg ENOENT'));
  /* ENOENT 与 ffmpeg 同时出现时，应该优先说"没装 ffmpeg"而不是"找不到文件"。
   * 这条锁的是规则顺序：具体规则要排在 ENOENT 这类笼统规则前面。 */
  assert.strictEqual(h.code, 'ENGINE_MISSING', '实际命中 ' + h.code + '：' + h.message);
});

/* ---- 2. 认不出来时不许编造 ---- */
t('E10 认不出的错误原样返回，matched=false', () => {
  const raw = 'Something completely novel went wrong at 0xDEADBEEF';
  const h = H.humanize(new Error(raw));
  assert.strictEqual(h.matched, false);
  assert.ok(h.message.includes('Something completely novel'), '把原文弄丢了：' + h.message);
  assert.strictEqual(h.advice, '', '认不出时不该编建议');
});

t('E11 short() 对认不出的错误只回原文（不拼"建议："空壳）', () => {
  const s = H.short(new Error('something nobody has seen before'));
  assert.ok(!/建议：|Tip:/.test(s), '不该出现空建议：' + s);
});

/* ---- 3. 双语 ---- */
t('E12 英文模式下给英文文案与英文建议', () => {
  const h = H.humanize({ code: 'ENOENT' }, 'en');
  assert.strictEqual(h.code, 'FILE_NOT_FOUND');
  assert.ok(/could not be found/i.test(h.message), '实际：' + h.message);
  assert.ok(/[a-z]/i.test(h.advice) && !/[\u4e00-\u9fa5]/.test(h.advice), '英文建议里混了中文：' + h.advice);
});

t('E13 所有规则都写了中英文与两侧建议', () => {
  for (const r of H.RULES) {
    assert.ok(r.code, '缺 code');
    assert.ok(r.zh && r.en, r.code + ' 缺双语 message');
    assert.ok(r.adviceZh && r.adviceEn, r.code + ' 缺双语 advice');
  }
});

/* ---- 4. short() 的形态 ---- */
t('E14 short() 含"发生了什么"和"怎么办"两截', () => {
  const s = H.short({ code: 'DISK_FULL' });
  assert.ok(/空间/.test(s), '缺原因：' + s);
  assert.ok(/建议/.test(s), '缺建议：' + s);
});

/* ---- 5. 输入健壮性 ---- */
t('E15 各种畸形输入不抛', () => {
  for (const bad of [null, undefined, 0, '', false, {}, [], { message: null }, { code: {} }]) {
    assert.doesNotThrow(() => H.humanize(bad), '输入 ' + JSON.stringify(bad) + ' 抛了');
  }
});

t('E16 错误对象里 stderr/stdout 也算线索', () => {
  /* 真实的 spawn 错误把有用信息放在 stderr 里，message 只有 "Command failed" */
  const h = H.humanize({ message: 'Command failed: shutdown /a', stderr: 'Unable to abort the system shutdown because no shutdown was in progress.' });
  assert.strictEqual(h.code, 'SHUTDOWN_NO_PLAN', '没看 stderr');
});

t('E17 同一 code 的多条规则文案必须一致（自造码与系统原文是两个入口）', () => {
  /* 【允许同 code 多条规则】lib/errors.js 的自造码（DISK_FULL）与系统原文
   * （ENOSPC）是两个入口、同一个语义，各写一条更清楚。
   * 但文案必须相同 —— 否则同一个错误会因入口不同给出不同提示。 */
  const byCode = new Map();
  for (const r of H.RULES) {
    if (!byCode.has(r.code)) { byCode.set(r.code, r); continue; }
    const prev = byCode.get(r.code);
    assert.strictEqual(r.zh, prev.zh, r.code + ' 的两条规则中文文案不一致');
    assert.strictEqual(r.en, prev.en, r.code + ' 的两条规则英文文案不一致');
    assert.strictEqual(r.adviceZh, prev.adviceZh, r.code + ' 的中文建议不一致');
    assert.strictEqual(r.adviceEn, prev.adviceEn, r.code + ' 的英文建议不一致');
  }
  assert.ok(byCode.size >= 15, '规则太少，可能漏了：' + byCode.size);
});

t('E18 把文件夹当文件用 → 说"这是文件夹"，不能归成权限不足', () => {
  /* 锁的是：目录当文件操作的真实原文必须落在 PATH_IS_DIR，而不是被
   * EPERM 规则吃掉变成「需要管理员权限」（提权也解决不了）。
   * 只能靠这条行为断言守 —— 规则顺序一改就会静默退化。 */
  const h = H.humanize(new Error("EPERM: illegal operation on a directory, open 'D:\\some\\dir'"));
  assert.strictEqual(h.code, 'PATH_IS_DIR', '实际：' + h.code);
  assert.ok(/文件夹/.test(h.message), '实际：' + h.message);
});

t('E19 ENOTDIR → "路径中间一段不是文件夹"', () => {
  /* 锁的是：ENOTDIR 不能被归到「找不到文件」—— 前者是路径结构错，
   * 后者是路径不存在，用户要改的地方完全不同。 */
  const h = H.humanize(new Error("ENOTDIR: not a directory, scandir 'D:\\a.txt\\b'"));
  assert.strictEqual(h.code, 'PATH_NOT_DIR', '实际：' + h.code);
});

t('E20 写保护 → 只读介质，提示换可写目录', () => {
  /* 锁的是：写保护类原文归到 DISK_READONLY，且建议必须是「换目录」，
   * 而不是笼统的「操作失败」。 */
  const h = H.humanize(new Error('EROFS: read-only file system, open "/mnt/usb/x"'));
  assert.strictEqual(h.code, 'DISK_READONLY', '实际：' + h.code);
  assert.ok(/写|只读/.test(h.advice), '实际建议：' + h.advice);
});

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
