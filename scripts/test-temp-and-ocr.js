'use strict';
/* 14b) OCR 重入护栏要给出可理解的提示
 * 14c) 临时名白名单漏了 tempPathFor 的产出；hosts 的 tmp 要显式声明不清扫
 * 17b) 目标体积的 MB 口径要在界面上标清楚
 */
const path = require('path');
const assert = require('assert');
const { createSuite, srcText } = require('./lib/harness');
const { t, done } = createSuite({ order: 'sequential' });

const TN = require(path.join(__dirname, '..', 'lib', 'temp-names'));

/* ============ 14c) 白名单 ============ */
t('TN1 tempPathFor 的产出被认成自己的临时文件', () => {
  /* 锁的是：生成器在 lib/fs-ops.js、白名单在 lib/temp-names.js，
   * 两边靠人记得同步 —— 实测就是漏了：
   * isOwnTempName('out.mkv.merging-1700000000000-a1b2') 返回 false，
   * 于是这类残留永远不会被清扫，用户目录里越堆越多。 */
  const sample = TN.tempPathFor('out.mkv', 'merging');
  assert.strictEqual(TN.isOwnTempName(path.basename(sample)), true,
    'tempPathFor 的产出没被白名单覆盖：' + sample);
});

t('TN2 生成器与白名单现在在同一个文件里（结构上不会再分叉）', () => {
  /* 锁的是：又把 tempPathFor 挪回 lib/fs-ops.js —— 那正是漏登记的原因。 */
  const tn = srcText('lib/temp-names.js');
  assert.ok(/function tempPathFor/.test(tn), 'tempPathFor 不在 temp-names 里');
  const fso = srcText('lib/fs-ops.js');
  /* 锁的是：两边各留一份实现 —— 生成形态与白名单迟早对不上。 */
  assert.ok(!/function tempPathFor\s*\(/.test(fso),
    'lib/fs-ops.js 里还留着一份 tempPathFor 实现（应改为 require）');
});

t('TN3 hosts 的两个备份被显式声明为「不清扫」', () => {
  /* 锁的是：有人看到 hosts.hehe.tmp / hosts.hehe.restore.tmp 没被任何正则
   * 覆盖，就顺手补一条 —— 那会把用户灾难恢复时唯一的备份删掉。 */
  assert.ok(Array.isArray(TN.MUST_NOT_SWEEP), '没有 MUST_NOT_SWEEP 声明');
  const names = TN.MUST_NOT_SWEEP.map((x) => x.name);
  assert.ok(names.includes('hosts.hehe.tmp'), 'hosts.hehe.tmp 未被声明');
  assert.ok(names.includes('hosts.hehe.restore.tmp'), 'hosts.hehe.restore.tmp 未被声明');
  /* 并且它们确实不在清扫白名单里（声明 ≠ 放行） */
  /* 锁的是：声明了却又把它们加进白名单 —— 那声明就变成谎话。 */
  assert.strictEqual(TN.isOwnTempName('hosts.hehe.tmp'), false,
    'hosts.hehe.tmp 被清扫白名单覆盖了（那是灾难恢复用的备份）');
  assert.strictEqual(TN.isOwnTempName('hosts.hehe.restore.tmp'), false,
    'hosts.hehe.restore.tmp 被清扫白名单覆盖了');
});

t('TN4 白名单不能把正常用户文件误判成临时产物', () => {
  /* 锁的是：新加的正则写得太宽（例如 \.+.*-\d+-.*），
   * 把用户的普通文件当成自家残留删掉。 */
  const normal = ['报告.docx', 'out.mkv', 'a.tar.gz', 'photo-2024.jpg', 'notes-1.txt'];
  for (const n of normal) {
    /* 锁的是：过宽的规则 → 删用户文件。 */
    assert.strictEqual(TN.isOwnTempName(n), false, '正常文件被判成了临时产物：' + n);
  }
});

/* ============ 14b) OCR 重入 ============ */
t('OCR1 批量 OCR 的重入挡板给了可理解的提示（不是静默 return）', () => {
  const src = srcText('js/tools/media/batch-ocr.js');
  /* 锁的是：裸 `if (running) return;` —— 点了没反应也没提示，
   * 而超时并不会杀掉后台 worker，用户完全不知道发生了什么。 */
  const i = src.indexOf('if (running) {');
  assert.ok(i > 0, '还是裸 return，没有给出提示');
  const seg = src.slice(i, i + 300);
  /* 锁的是：提示只说"已在运行中"、看不出"上一次可能还在后台耗着" ——
   * 而超时并不会杀掉 worker，用户不知道等的是什么。 */
  assert.ok(/上一次识别/.test(seg), '提示里没有说明"上一次仍在进行"');
  /* 锁的是：只改状态行不给 toast —— 不看底部状态栏的用户完全感知不到。 */
  assert.ok(/toast\(/.test(seg), '没有 toast 提示');
});

t('OCR2 批量 OCR 仍保留超时归因与 finally 复位', () => {
  const src = srcText('js/tools/media/batch-ocr.js');
  /* 锁的是：为了加提示而把已有的超时保护/复位弄丢 ——
   * 那会让整批卡死或按钮永久不可用。
   * v0.9 给批量识别加了停止按钮，finally 里同步复位按钮（取消后可回用）。 */
  assert.ok(/OcrGuard\.withTimeout/.test(src), '单张超时保护不见了');
  /* 锁的是：finally 复位 running 与 prog —— v0.9 加停止按钮后还要同步复位
   * 按钮（取消后按钮可回用）。复位丢了表现为「第二次点开始没反应」。 */
  /* 锁的是：v0.9 后期给批量识别加了批次序号，finally 只在当前批复位；
   * 旧批不能把新批的按钮/进度关掉。复位本身仍必须存在。 */
  assert.ok(/if \(myRun === ocrSeq\) \{\s*running = false;\s*prog\.hide\(\);\s*ocrStopBtn\.disabled = true;(?:\s*ocrRunBtn\.disabled = false;)?/.test(src)
    && /finally \{[\s\S]{0,600}?terminateWorker\(w\);/.test(src),
    'finally 复位不见了（应同时复位 running / prog / 停止按钮，并终止本轮 worker）');
  /* 锁的是：改为显式持有 worker 后，停止/离页必须真的 terminate，
   * 否则「可取消」只是不再开始下一张，当前页仍会跑完。 */
  assert.ok(/async function startWorker\([\s\S]{0,260}?createWorker\(runLang, 1, TESS_OPTS\)/.test(src)
    && /function cancelWork\(\) \{[\s\S]{0,600}?terminateWorker\(w\);/.test(src),
    '没有显式创建并持有可终止的 OCR worker');
});

/* ============ 17b) MB 口径 ============ */
t('MB1 目标体积界面标明了 1 MB = 10^6 字节', () => {
  const src = srcText('js/tools/target-size.js');
  /* 锁的是：界面只写「MB」而换算用 10^6，与项目 fmtBytes 的 1024² 不同 ——
   * 用户填 10 MB、结果列表显示 9.5 MiB，看着像算错了。 */
  assert.ok(/10⁶|1,000,000/.test(src), '界面没有说明 MB 的口径');
  /* 换算本身保持不变（这是有意的设计选择，只是要标清楚） */
  /* 锁的是：为了"对齐"把换算改成 1024² —— 那会超过平台的上传限制。 */
  assert.ok(/mb \* 1000000/.test(src), '换算被改了（应保持 10^6）');
});

t('OCR3 createPending 消费成功删临时图，重截删旧图，离页放回槽位', async () => {
  const { createPending } = require('../lib/ocr-guard');
  assert.strictEqual(globalThis.OcrGuard, require('../lib/ocr-guard'),
    'UMD 包装在 globalThis 存在时必须把 OcrGuard 挂到 globalThis（渲染层 OCR 工具依赖该全局）');
  const g = globalThis;
  g.__ocrPendingPath = null; g.__ocrPendingOwner = null;
  const deleted = []; const opened = [];
  let gone = false; let seq = 0;
  const ctl = createPending({
    invoke: (ch, p) => { deleted.push([ch, p]); return Promise.resolve(true); },
    deleteChannel: 'fs:own-delete',
    isPageGone: () => gone, isConnected: () => true,
    nextSeq: () => ++seq, currentSeq: () => seq,
    open: (p) => { opened.push(p); return Promise.resolve(); }, onError: () => {},
  });
  g.__ocrPendingPath = 'p1';
  ctl.consume(0);
  await new Promise((r) => setTimeout(r, 15));
  assert.deepStrictEqual(opened, ['p1']);
  assert.deepStrictEqual(deleted, [['fs:own-delete', 'p1']]);
  opened.length = 0; deleted.length = 0;
  g.__ocrPendingPath = 'old'; ctl.consume(50);
  g.__ocrPendingPath = 'new'; ctl.consume(0);
  await new Promise((r) => setTimeout(r, 15));
  assert.deepStrictEqual(opened, ['new']);
  assert.ok(deleted.some((x) => x[1] === 'old') && deleted.some((x) => x[1] === 'new'));
  opened.length = 0; deleted.length = 0;
  g.__ocrPendingPath = 'left'; ctl.consume(50); ctl.drop(true);
  assert.strictEqual(g.__ocrPendingPath, 'left');
  assert.deepStrictEqual(deleted, []);
  await new Promise((r) => setTimeout(r, 60));
  assert.deepStrictEqual(opened, []);
  gone = true; g.__ocrPendingPath = null; g.__ocrPendingOwner = null;
});

t('OCR4 createPending 异常/竞态：打开失败归因并清理、离页与失联归还、序号过期与释放异常', async () => {
  const { createPending } = require('../lib/ocr-guard');
  const g = globalThis;
  g.__ocrPendingPath = null; g.__ocrPendingOwner = null;
  const events = [];
  let gone = false; let connected = true; let seq = 0; let mode = '';
  const ctl = createPending({
    invoke: (ch, p) => {
      if (mode === 'throwInvoke') throw new Error('invoke-boom');
      events.push(['del', p]);
      return Promise.resolve();
    },
    deleteChannel: 'del',
    isPageGone: () => gone, isConnected: () => connected,
    nextSeq: () => ++seq, currentSeq: () => (mode === 'stale' ? 0 : seq),
    open: (p) => {
      events.push(['open', p]);
      if (mode === 'failOpen') return Promise.reject(new Error('open-fail'));
      if (mode === 'mutateOwner') g.__ocrPendingOwner = 'other';
      if (mode === 'disconnectInOpen') connected = false;
      return Promise.resolve();
    },
    onError: (e) => events.push(['err', e.message]),
  });
  const settle = async (cond) => {
    const end = Date.now() + 2000;
    while (!cond() && Date.now() < end) await new Promise((r) => setTimeout(r, 5));
    await new Promise((r) => setTimeout(r, 0));
  };
  ctl.consume(0);
  assert.deepStrictEqual(events, [], '无待处理路径时不应触发任何动作');
  g.__ocrPendingPath = 'fail'; mode = 'failOpen';
  ctl.consume(0);
  await settle(() => events.some((x) => x[0] === 'err') && events.some((x) => x[0] === 'del'));
  assert.ok(events.some((x) => x[0] === 'err' && x[1] === 'open-fail'), '打开失败应回调 onError');
  assert.ok(events.some((x) => x[0] === 'del' && x[1] === 'fail'), '打开失败应归还/清理临时图');
  events.length = 0; mode = '';
  g.__ocrPendingPath = 'left'; ctl.consume(50); ctl.drop(true);
  assert.strictEqual(g.__ocrPendingPath, 'left', '离页或未触发时应把待处理图放回槽位');
  await new Promise((r) => setTimeout(r, 15));
  assert.ok(!events.some((x) => x[0] === 'open'));
  events.length = 0; g.__ocrPendingPath = null;
  g.__ocrPendingPath = 'occupied'; ctl.consume(50); g.__ocrPendingPath = 'already'; ctl.drop(true);
  assert.ok(events.some((x) => x[0] === 'del' && x[1] === 'occupied'), '槽位被占时不能再覆盖，应清理待处理图');
  assert.strictEqual(g.__ocrPendingPath, 'already');
  events.length = 0;
  g.__ocrPendingPath = 'disc'; mode = 'disconnectInOpen'; connected = true; gone = false;
  ctl.consume(0);
  await settle(() => g.__ocrPendingPath === 'disc');
  assert.strictEqual(g.__ocrPendingPath, 'disc', '打开过程中失联应把图放回槽位');
  assert.ok(!events.some((x) => x[0] === 'del'), '失联归还时不应删除');
  events.length = 0; mode = ''; connected = true;
  g.__ocrPendingPath = 'moved'; mode = 'mutateOwner';
  ctl.consume(0);
  await settle(() => events.some((x) => x[0] === 'del' && x[1] === 'moved'));
  assert.ok(events.some((x) => x[0] === 'del' && x[1] === 'moved'), '归属 token 改变后必须清理旧图');
  events.length = 0; mode = 'stale';
  g.__ocrPendingPath = 'stale'; ctl.consume(0);
  await settle(() => events.some((x) => x[0] === 'del' && x[1] === 'stale'));
  assert.ok(events.some((x) => x[0] === 'del' && x[1] === 'stale'), '序号过期后必须清理旧图');
  assert.ok(!events.some((x) => x[0] === 'open' && x[1] === 'stale'));
  mode = 'throwInvoke'; ctl.release('boom');
  gone = true; g.__ocrPendingPath = 'skip'; events.length = 0; ctl.consume(0); ctl.drop(true);
  await new Promise((r) => setTimeout(r, 15));
  assert.deepStrictEqual(events, [], '页面已离开时 consume 不应动作');
  gone = false; mode = ''; g.__ocrPendingPath = null; g.__ocrPendingOwner = null;
});

t('OCR5 withTimeout 与 failReason：超时码、正常/异常透传、非法时长回退与六类归因', async () => {
  const { withTimeout, failReason } = require('../lib/ocr-guard');
  assert.strictEqual(await withTimeout(Promise.resolve(42), 50), 42, '正常 promise 应原样返回');
  assert.strictEqual(await withTimeout(Promise.resolve('ok'), Infinity), 'ok', 'Infinity 不能立刻超时，应回退默认并保留结果');
  assert.strictEqual(await withTimeout(Promise.resolve('ok2'), 'bad'), 'ok2');
  await assert.rejects(() => withTimeout(new Promise(() => {}), 15),
    (e) => e && e.code === 'OCR_TIMEOUT' && e.message === '识别超时', '默认超时消息与错误码不正确');
  await assert.rejects(() => withTimeout(new Promise(() => {}), 15, '自定义超时'),
    (e) => e && e.code === 'OCR_TIMEOUT' && e.message === '自定义超时', '自定义超时消息丢失');
  await assert.rejects(() => withTimeout(Promise.reject(new Error('engine-boom')), 50), /engine-boom/, '引擎错误应原样透传');
  assert.strictEqual(failReason(null), '识别失败（原因未知）');
  assert.ok(failReason({ code: 'OCR_TIMEOUT' }).includes('识别超时'));
  assert.ok(failReason(new Error('WebAssembly compile failed')).includes('WebAssembly 被安全策略阻止'));
  assert.ok(failReason(new Error('Failed to fetch traineddata')).includes('语言包下载失败'));
  assert.ok(failReason(new Error('worker crashed')).includes('OCR 后台线程启动失败'));
  assert.strictEqual(failReason(new Error('plain-error')), 'plain-error');
  assert.strictEqual(failReason('raw-string'), 'raw-string');
});

t('OCR6 超时后迟到的成功/失败被忽略，非法时长全部回退默认', async () => {
  const { withTimeout } = require('../lib/ocr-guard');
  let lateResolve; let lateReject;
  const ok = withTimeout(new Promise((r) => { lateResolve = r; }), 5);
  const bad = withTimeout(new Promise((_, j) => { lateReject = j; }), 5);
  await assert.rejects(() => ok, (e) => e && e.code === 'OCR_TIMEOUT');
  await assert.rejects(() => bad, (e) => e && e.code === 'OCR_TIMEOUT');
  lateResolve('late-ok');
  lateReject(new Error('late-bad'));
  await new Promise((r) => setTimeout(r, 10));
  assert.strictEqual(await withTimeout(Promise.resolve('z'), 0), 'z');
  assert.strictEqual(await withTimeout(Promise.resolve('n'), -5), 'n');
  assert.strictEqual(await withTimeout(Promise.resolve('big'), 0x80000000), 'big');
});

t('OCR7 释放空路径、invoke 拒绝、默认延迟、空定时器与离页放回', async () => {
  const { createPending } = require('../lib/ocr-guard');
  const g = globalThis;
  g.__ocrPendingPath = null; g.__ocrPendingOwner = null;
  const deleted = []; const opened = []; const errs = [];
  let gone = false; let connected = true; let seq = 0; let mode = '';
  const ctl = createPending({
    invoke: (ch, p) => {
      deleted.push(p);
      if (mode === 'rejectInvoke') return Promise.reject(new Error('del-fail'));
      return Promise.resolve(true);
    },
    deleteChannel: 'del',
    isPageGone: () => gone, isConnected: () => connected,
    nextSeq: () => ++seq, currentSeq: () => seq,
    open: (p) => {
      opened.push(p);
      if (mode === 'goneInOpen') gone = true;
      if (mode === 'failDisconnected') connected = false;
      if (mode === 'failGone') gone = true;
      if (mode === 'failDisconnected' || mode === 'failGone' || mode === 'failOpen') return Promise.reject(new Error('open-fail'));
      return Promise.resolve();
    },
    onError: (e) => errs.push(e.message),
  });
  ctl.release(null);
  ctl.drop(true);
  mode = 'rejectInvoke';
  ctl.release('rej');
  await new Promise((r) => setTimeout(r, 5));
  assert.deepStrictEqual(deleted, ['rej']);
  mode = '';
  g.__ocrPendingPath = 'def';
  ctl.consume();
  ctl.drop(false);
  ctl.drop(false);
  assert.deepStrictEqual(opened, []);
  deleted.length = 0; opened.length = 0; errs.length = 0;
  gone = false; connected = true; seq = 0;
  g.__ocrPendingPath = 'gone-delay';
  ctl.consume(10);
  await new Promise((r) => setTimeout(r, 5));
  gone = true;
  await new Promise((r) => setTimeout(r, 15));
  assert.strictEqual(g.__ocrPendingPath, 'gone-delay');
  assert.deepStrictEqual(opened, []);
  gone = false; connected = true; deleted.length = 0;
  g.__ocrPendingPath = 'disc-delay';
  ctl.consume(10);
  await new Promise((r) => setTimeout(r, 5));
  connected = false;
  await new Promise((r) => setTimeout(r, 15));
  assert.strictEqual(g.__ocrPendingPath, 'disc-delay');
  connected = true; deleted.length = 0; opened.length = 0;
  g.__ocrPendingPath = 'gone-open'; mode = 'goneInOpen';
  ctl.consume(0);
  await new Promise((r) => setTimeout(r, 15));
  assert.strictEqual(g.__ocrPendingPath, 'gone-open');
  assert.deepStrictEqual(deleted, []);
  gone = false; connected = true; deleted.length = 0; opened.length = 0; errs.length = 0;
  g.__ocrPendingPath = 'fail-disc'; mode = 'failDisconnected';
  ctl.consume(0);
  await new Promise((r) => setTimeout(r, 15));
  assert.deepStrictEqual(errs, []);
  assert.deepStrictEqual(deleted, ['fail-disc']);
  connected = true; gone = false; deleted.length = 0; errs.length = 0;
  g.__ocrPendingPath = 'fail-gone'; mode = 'failGone';
  ctl.consume(0);
  await new Promise((r) => setTimeout(r, 15));
  assert.deepStrictEqual(errs, []);
  assert.deepStrictEqual(deleted, ['fail-gone']);
  gone = false; connected = true; deleted.length = 0;
  g.__ocrPendingPath = 'no-owner';
  ctl.consume(30);
  g.__ocrPendingOwner = null;
  ctl.drop(true);
  assert.strictEqual(g.__ocrPendingPath, 'no-owner');
  /* 定时器触发时页面失联，且槽位归属已换成别的 token：旧图必须直接清理，不能放回槽位。 */
  gone = false; connected = true; deleted.length = 0; opened.length = 0;
  g.__ocrPendingPath = 'owner-changed';
  ctl.consume(10);
  await new Promise((r) => setTimeout(r, 5));
  g.__ocrPendingOwner = 'new-owner';
  connected = false;
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(deleted.includes('owner-changed'), '归属 token 改变后失联归还必须清理旧图');
  assert.strictEqual(g.__ocrPendingPath, null, '旧图不能覆盖新归属的槽位');
  g.__ocrPendingPath = null; g.__ocrPendingOwner = null;
});

done();
