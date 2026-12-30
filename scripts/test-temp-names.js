'use strict';
/* 临时名生成器与清理白名单的一致性自检。
 * 【这个测试本身就是防"新增产物忘登记"的护栏】
 * 事故背景：.hehe-7zx-* 带前导点，白名单正则却写成 ^hehe-7zx-（不带点），
 * 于是那个暂存目录永远匹配不上白名单，7z 解压崩溃后永久残留在用户目录里，
 * 而「清理临时文件」扫不到它。
 */
const assert = require('assert');
const path = require('path');
const T = require('../lib/temp-names');

const { t, done, readMain, srcText } = require('./lib/harness');
/* 主进程源码：迁移来的 17 号用例要扫全项目查裸 rename。 */
const mainSrc = readMain({ raw: true });

const NOW = 1700000000000;
const HEX = 'abc123';

/* ============ 三类临时产物，性质不同 ============
 *
 * A 类「全局清扫型」：产物落在 %TEMP% 或用户目录里，且**没有自己的清理代码兜底**
 *    （进程崩溃后就留在那儿了）。必须能被 OWN_TEMP_PATTERNS 命中。
 *
 * B 类「带本应用标记的中间产物」：名字里带 hehe 标记，且内容一定是"未完成的副本"
 *    （原子写入的 .hehe-w-/.hehe-bak-、加解密的 .hehe-crypt-）。
 *    清掉它们安全（它们不是用户的正式数据），所以**也**在白名单里 ——
 *    这样崩溃后残留能被「清理临时文件」扫到。
 *
 * C 类「绝不能进白名单」：产物紧挨着用户正式数据、且由产生它的代码自己回收：
 *      · 搬家的 .hehe-bak 里装着用户的整个目录 —— 自动删等于毁数据
 *        （main.js 用 BAK_LEFTOVER 拦住"还有残留备份"的操作，交给用户确认）；
 *      · 下载的 .part 在用户指定目录（例如下载文件夹），不属于 %TEMP% 清扫范围，
 *        由 downloadToFile 自己在成功/失败路径上回收。
 */

/* A 类：必须被白名单命中 */
const GLOBAL_SWEEP = [
  ['snipTmp', T.snipTmp({ now: NOW, hex: HEX })],
  ['ffmpegZip', T.ffmpegZip({ now: NOW })],
  ['recSegDir', T.recSegDir({ now: NOW })],
  ['tgtTmpDir', T.tgtTmpDir({ now: NOW, hex: HEX })],
  ['uniqTmpDir', T.uniqTmpDir({ now: NOW, hex: HEX })],
  ['sevenStagingDir', T.sevenStagingDir('D:/out', { now: NOW, hex: HEX })],
  ['updateLogName', T.updateLogName('20260101-010101')],
  ['rollbackLogName', T.rollbackLogName('20260101-010101')],
  ['installerTempDir', 'hehe-installer-uvr5-Ab12Cd'],
];

/* B 类：带本应用标记的中间产物 —— 也必须在白名单里（崩溃残留要能被扫到） */
const MARKED_INTERMEDIATE = [
  ['writeTmp', T.writeTmp('D:/a/x.txt', 'tag1')],
  ['writeBak', T.writeBak('D:/a/x.txt', 'tag1')],
  ['cryptTmp', T.cryptTmp('D:/a/out.enc', { now: NOW, hex: HEX })],
];

/* C 类：绝不能进白名单 —— 是用户数据或由 owner 回收 */
const MUST_NOT_SWEEP = [
  ['dirmoveBak', T.dirmoveBak('D:/src')],
  ['downloadPart', T.downloadPart('D:/a/setup.exe', { now: NOW, hex: HEX })],
];

t('10a 全局清扫型产物（A 类）都能被 OWN_TEMP_PATTERNS 命中', () => {
  const miss = [];
  for (const [fn, full] of GLOBAL_SWEEP) {
    const base = path.basename(full);
    if (!T.isOwnTempName(base)) miss.push(fn + ' → ' + base);
  }
  assert.deepStrictEqual(miss, [],
    '这些产物匹配不上清理白名单（崩溃后会永久残留、且自动清理扫不到）：\n  ' + miss.join('\n  '));
});

t('10a2 带本应用标记的中间产物（B 类）也要能被扫到', () => {
  /* 它们的内容一定是"未完成的副本"（不是用户的正式数据），
   * 所以清掉安全；但崩溃后可能残留，也必须能被清理功能扫到。 */
  const miss = [];
  for (const [fn, full] of MARKED_INTERMEDIATE) {
    const base = path.basename(full);
    if (!T.isOwnTempName(base)) miss.push(fn + ' → ' + base);
  }
  assert.deepStrictEqual(miss, [], '这些带标记的中间产物没进白名单：\n  ' + miss.join('\n  '));
});

t('10a3 C 类产物绝不能进白名单 —— 删了就是数据事故', () => {
  /* 【这条是反向断言，比"能命中"更要紧】
   * 搬家的 .hehe-bak 里是用户整个目录，下载的 .part 在用户指定目录。
   * 若有人"顺手"把它们加进白名单，「清理临时文件」就可能删掉用户数据。 */
  const wrong = [];
  for (const [fn, full] of MUST_NOT_SWEEP) {
    const base = path.basename(full);
    if (T.isOwnTempName(base)) wrong.push(fn + ' → ' + base);
  }
  assert.deepStrictEqual(wrong, [],
    '这些名字进了清理白名单，可能被「清理临时文件」删掉用户数据：\n  ' + wrong.join('\n  '));
});

t('10b 带前导点的产物：有前导点、无前导点两种形态都能命中', () => {
  /* 老版本留下的无点文件也必须能清理（正则用 \.? 兼容）。
   * 这条单独列出来，是因为"带点"那次事故的根因就在这里。 */
  const withDot = path.basename(T.sevenStagingDir('', { now: NOW, hex: HEX }));
  const withoutDot = withDot.replace(/^\./, '');
  assert.ok(T.isOwnTempName(withDot), '带点的 7z 暂存目录应当命中：' + withDot);
  assert.ok(T.isOwnTempName(withoutDot), '无点的 7z 暂存目录（老版本残留）也应当命中：' + withoutDot);
});

t('10c 同一毫秒内两次调用不撞名', () => {
  /* 撞名在这里是真事故：两次截图写出同一个 PNG 路径，第一张被覆盖；
   * 两个压缩任务共用同一个暂存目录，第二个会踩到第一个的半成品。 */
  const a = T.snipTmp({ now: NOW, hex: 'aaaaaa' });
  const b = T.snipTmp({ now: NOW, hex: 'bbbbbb' });
  assert.notStrictEqual(a, b, '同一毫秒 + 不同随机后缀应当得到不同文件名');
  /* 不注入 hex 时用真随机源，也应当不撞 */
  const c = T.snipTmp({ now: NOW });
  const d = T.snipTmp({ now: NOW });
  assert.notStrictEqual(c, d, '真随机源下同一毫秒两次调用也不该撞名：' + c + ' vs ' + d);
});

/* 【锁的是】这两个函数原先只用 Date.now()，是模块契约「所有生成函数
 * 同一毫秒内不撞名」的两个漏网例外（10c 只覆盖了 snipTmp）。
 * 撞名会把第二个任务的产物写进第一个任务的半成品目录。 */
t('10c2 录制分段目录与 FFmpeg 安装包也不撞名', () => {
  const r1 = T.recSegDir({ now: NOW, hex: 'aaaaaa' });
  const r2 = T.recSegDir({ now: NOW, hex: 'bbbbbb' });
  assert.notStrictEqual(r1, r2, '同一毫秒两次录制应得到不同目录');
  const f1 = T.ffmpegZip({ now: NOW, hex: 'aaaaaa' });
  const f2 = T.ffmpegZip({ now: NOW, hex: 'bbbbbb' });
  assert.notStrictEqual(f1, f2, '同一毫秒两次下载应得到不同文件名');
  /* 名字还得仍被清理白名单命中（加了随机后缀不能破坏前缀约定） */
  assert.ok(T.isOwnTempName(path.basename(r1)), 'recSegDir 不再命中白名单: ' + r1);
  assert.ok(T.isOwnTempName(path.basename(f1)), 'ffmpegZip 不再命中白名单: ' + f1);
});

t('10d 不该被误判成我们的临时产物', () => {
  /* 反向：别人的文件不能被白名单命中（否则"清理临时文件"会误删别人的东西）。
   * 这一条比"能命中"更要紧 —— 误删是数据事故。 */
  const strangers = [
    'my-notes.txt',
    'setup.exe',
    'photo.jpg',
    'cache.db',
    'hehe-data.json',          // 本应用的数据文件，不是临时产物
    'hehe-toolbox-Portable.exe', // 打包产物名，不该被清理
    'document.part-1',          // 别人的下载残留（没有 ts-hex 形态）
    'hehe-installer-',          // 前缀本身没有 appId/随机后缀，不是合法目录名
  ];
  const wrong = strangers.filter((n) => T.isOwnTempName(n));
  assert.deepStrictEqual(wrong, [], '这些普通文件被误判成临时产物（清理会误删）：' + wrong.join(', '));
});

t('RT1 批量重命名的暂存名：渲染层拼的形态必须被白名单命中', () => {
  /* 锁的是：file-tools.js 批量重命名两阶段执行的临时名 `.hehe-ren-<ts>-<seq><ext>`。
   * 它由**渲染层**手拼（渲染层拿不到 require，lib/temp-names.js 依赖 node 模块，
   * 无法 <script> 引入），所以"生成"与"白名单"分居两个文件 —— 正是本文件头
   * 描述的那类事故形态（.hehe-7zx- 带点漏登记的翻版）。
   * 行为断言（白名单命中样例）之外，还必须用源码断言锁两件事：
   *   ① 渲染层拼名模板仍是 `.hehe-ren-`（若改成别的形态，白名单就又认不出 ——
   *      行为层无法发现，因为测试样例是自己造的、不经过渲染层真实拼接）；
   *   ② 时间戳来自批次级变量（同批可辨识、排序不漂移）。
   * 这是「无法行为化」的典型：渲染层拼接逻辑只能在真实页面里触发，CI 跑不了。 */
  const src = srcText('lib/fs-tx.js');
  /* 锁的是：事务名模板被改名（.hehe-tx- 前缀丢失）→ 白名单全部失配。 */
  const m = src.match(/\|\|\s*['"]\.hehe-tx-['"]/);
  assert.ok(m, 'lib/fs-tx.js 里找不到 .hehe-tx- 临时名模板（请同步白名单与本用例）');
  /* 白名单必须命中事务引擎实际产出的形态：交换重命名 / 多位序号 / 无扩展名 */
  const samples = [
    '.hehe-tx-m9qk3-ab12cd-1.jpg',
    '.hehe-tx-m9qk3-ab12cd-12.txt',
    '.hehe-tx-m9qk3-ab12cd-3',
  ];
  for (const s of samples) {
    assert.ok(T.isOwnTempName(s), '白名单认不出事务重命名暂存名（崩溃后永久残留）：' + s);
  }
  /* 锁的是：形态相近但非本应用产物被误收 —— 清理会误删用户文件。 */
  assert.ok(!T.isOwnTempName('.hehe-tx-x-1.jpg'), '随机段混入异常形态不应命中');
  assert.ok(!T.isOwnTempName('.hehe-tx-m9qk3-ab12cd-x.jpg'), '序号位置非数字不应命中');
  /* 锁的是：批次级 nonce 被改回逐文件 Date.now()，同毫秒可撞名。 */
  assert.ok(/const nonce = d\.nonce \|\| String\(Date\.now\(\)\);/.test(src), '临时名 nonce 应来自批次级变量而非逐文件 Date.now()');
});

t('10e OWN_TEMP_PATTERNS 非空且每条都是正则', () => {
  assert.ok(T.OWN_TEMP_PATTERNS.length > 0, '白名单不能是空的');
  for (const re of T.OWN_TEMP_PATTERNS) assert.ok(re instanceof RegExp, '白名单里混进了非正则');
});

t('17 全项目：凡是从 %TEMP% 提交到用户输出目录的地方，都不该用裸 rename', () => {
  /* 扫所有 handler 里出现的 fsp.rename(，逐一人工分类过一次：
   * 允许的只有「同目录内的原子改名」——即源和目标都由我们自己造、
   * 且一定同卷的场合（写临时文件后改名、源改名为 .bak、.bak 改回原名）。
   * 这里用「源头是不是 temp」作为粗略判据做回归锚点。 */
  const allowed = [
    'fsp.rename(tmp, dest)',            // writeFileAtomic：同目录临时文件
    'fsp.rename(dest, bak)',            // writeFileAtomic：同目录备份
    'fsp.rename(bak, dest)',            // writeFileAtomic：回滚
    'fsp.rename(from, to)',             // fs:rename 通道本身
    'fsp.rename(rf, rt)',               // fs:rename 通道本身（校验后使用解析的绝对路径）
    'fsp.rename(cryptTmp, outPath)',    // 临时名与目标是同一个父目录（outPath + 后缀）
    'fsp.rename(partTmp, finalOut)',    // fsOps.tempPathFor(finalOut)：同目录
    'fsp.rename(zipTmp, outZip)',       // zip 压缩：tempPathFor(outZip) 与目标同目录
    'fsp.rename(tmp, HOSTS_PATH)',      // hosts 临时文件在同目录
    'fsp.rename(tmp, dest)',            // downloadToFile：dest + '.part-...' 同目录
    /* FFmpeg 手动挑选的备用名分支：writeTmp(dest) 就在 dest 的父目录里，
     * 与目标同卷；变量叫 tmp2 只是与上一分支的 tmp 区分。 */
    'fsp.rename(tmp2, dest)',           // FFmpeg 挑选：同目录临时名
      /* 定时备份：tmpDir = destRoot + '.hehe-bak-<时间戳>'，建在**目标目录的同级**，
       * 与最终目标同卷，所以这一步改名不会跨卷。变量名带 dir 只是因为它是个目录。 */
      'fsp.rename(tmpDir, destRoot)',     // 定时备份：同级临时目录改名
    /* 增量备份：part = t + '.hehe-part'，t 就在**目标备份目录里**，
     * 两者同目录同卷，改名不会跨卷。这是"单文件先写临时名再改名"，
     * 保证一个文件不会留半截。 */
    'fsp.rename(part, t)',              // 增量备份：同目录 part → 正式名
    'fsp.rename(srcAbs, bakPath)',      // 搬家：源改名为同级 .bak
    'fsp.rename(bakPath, srcPath)',     // 搬家回滚
    'fsp.rename(src, dst)',             // moveFile 内部（EXDEV 已兜底）
    'fsp.rename(dst, back)',            // 7z 解压失败回滚：把条目搬回 staging（同卷）
    /* 全量备份「三步换位」（R35-13）：先把旧备份改名为同级 .hehe-old-<stamp> 让位，
     * 再把 tmpDir 上位，最后删旧的；失败时把 old 改回原名。
     * 三处都在**目标备份目录的同级**，与最终目标同卷，不会跨卷。 */
    'fsp.rename(destRoot, oldDir)',     // 全量备份：旧目录让位为同级 .hehe-old-*
    'fsp.rename(oldDir, destRoot)',     // 全量备份：上位失败时旧目录改回原名
    'fsp.rename(tmp, file)',            // 事务日志原子落盘：临时文件与 journal 同目录同卷
  ];
  const hits = [...mainSrc.matchAll(/fsp\.rename\(([^)]*)\)/g)].map((m) => 'fsp.rename(' + m[1] + ')');
  /* 锁的是：fsp.rename 的调用清单出现新成员 —— 新调用若跨卷（源在 %TEMP%、
   * 目标在用户盘）必须走 moveFile。这是"调用点清单"型源码断言：能列全的前提
   * 是跑全部 handler，行为断言构造不出来。 */
  const unknown = [...new Set(hits)].filter((h) => !allowed.includes(h));
  assert.deepStrictEqual(unknown, [],
    '出现了未分类的 fsp.rename：' + unknown.join(' | ') +
    '。如果它跨卷（源在 %TEMP%、目标在用户盘），必须改用 moveFile。');
});


done();
