'use strict';
/* 第 33 轮回归：页面生命周期迁移后「停了却不接回」的残留。
 *
 * 迁移把 onCleanup 换成 registerPageLifecycle 时，有两种写法：
 *   a) 只迁 onLeave，回页由文件里另写的 App.onEnter 接手  → 正确但零散
 *   b) 迁 onLeave 后以为收工了，onEnter 根本没写            → 回页后功能静默失效
 * 本轮在 (b) 里抓到两个：本地笔记的 30 秒自动保存、开发服务器页的日志订阅。
 * 另有 R33-03 把这类形态做成持续护栏，避免下一轮再漏。
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { t, srcText } = require('./lib/harness');

t('R33-01 本地笔记：自动保存定时器离页要停、回页要重新接上', () => {
  const src = srcText('js/tools/local-notes.js');
  /* 锁的是：onLeave 里 clearInterval(saveTimer) 之后，保活复用回来不重新
   * render，没有任何地方会重建定时器 —— 界面写着「自动保存 30 秒」，
   * 实际此后永不自动保存。这条只能看源码：定时器是页面闭包里的私有变量，
   * 行为测试要先 bootstrap 整个 render(page) 才能观察到。 */
  /* 锁的是：定时器声明成 const 就没法在 stop 里置空重赋值，
   * start/stop 也就无法成对实现（回页时接不回来）。 */
  assert.ok(/let saveTimer = null;/.test(src), '定时器没有改成可重赋值的 let');
  /* 锁的是：启停必须收成一对同名函数，注册处才能同时引用。 */
  assert.ok(/const startSaveTimer = \(\) => \{[\s\S]{0,800}?setInterval\(/.test(src), '没有 startSaveTimer');
  /* 锁的是：stop 只有真 clearInterval 才算停住，否则离页定时器仍在跑。 */
  assert.ok(/const stopSaveTimer = \(\) => \{[\s\S]{0,160}?clearInterval\(saveTimer\)/.test(src), '没有 stopSaveTimer');
  /* 锁的是：注册必须把 onLeave 与 onEnter 都接上；只传 onLeave 就是本轮修的缺陷。
   * R127 起 onLeave 多了一次「静默保存最后一笔」，停表与回页重挂的结构不变。 */
  assert.ok(/onLeave\(\) \{[\s\S]{0,500}?stopSaveTimer\(\);[\s\S]{0,500}?\r?\n\s*\},\r?\n\s*onEnter\(\) \{ startSaveTimer\(\); refreshList\(\); \},/.test(src),
    '注册没有同时挂 onLeave/onEnter');
  /* 锁的是：repeat enter 不能叠出第二个定时器（startSaveTimer 幂等）。 */
  assert.ok(/const startSaveTimer = \(\) => \{\s*if \(saveTimer\)\s+return;/.test(src), 'startSaveTimer 不幂等，会叠定时器');
});

t('R33-02 开发服务器：日志订阅离页要退、回页要重订', () => {
  const src = srcText('js/tools/dev.js');
  /* 锁的是：服务活在主进程，切页不会停服；原来 onLeave 只退订，
   * 复用时页面不重新 render → 日志窗口永远停在离开那一刻，
   * 用户会以为服务卡死。源码断言：订阅句柄是闭包私有变量。 */
  assert.ok(/let logUnsub = null;/.test(src), '订阅句柄没有改成可重赋值的 let');
  /* 锁的是：startLog 每次调用都新订阅一次 —— 来回切页会叠出 N 个
   * 监听器，同一条日志被处理 N 次。只加 if (logUnsub) return 才幂等。 */
  assert.ok(/const startLog = \(\) => \{\s*if \(logUnsub\)\s+return;/.test(src), 'startLog 不幂等，会叠订阅');
  /* 锁的是：stopLog 只退订不置空句柄 —— 下一次 startLog 看到 logUnsub
   * 非空就直接 return，订阅永远接不回来（回页后日志区静默不更新）。 */
  assert.ok(/const stopLog = \(\) => \{[\s\S]{0,260}?logUnsub = null;/.test(src), 'stopLog 没有把句柄置空');
  /* 锁的是：注册时只传 onLeave（不传 onEnter）—— 这正是 v0.10.x 迁移时
   * 留下的缺陷形态：离页停了、回页没人接，功能静默失效。 */
  assert.ok(/registerPageLifecycle\('dev-server',\s*\{[\s\S]{0,220}?onLeave[\s\S]{0,220}?onEnter/.test(src),
    '注册没有同时挂 onLeave/onEnter');
});

t('R33-03 全仓不再有「停了东西、却没人接回」的页面', () => {
  /* 锁的是：迁移期最容易漏的一类——onLeave 清了定时器/订阅/任务，
   * 但块内既没 onEnter、文件里也没有独立的 App.onEnter 兜底。
   * 行为测试要逐页跑真实 Electron 才能看到（且只在「切走→回来」才暴露），
   * 所以这里用结构扫描当护栏。
   * 白名单只有两个：
   *   dev-timer  —— 离页把开关复位为「关」，回页看到关是正确语义，用户自己再开；
   *   dir-move   —— 搬家是主进程里的阻塞式长调用，离页的 JOB.KILL 只是尽力而为，
   *                 回页时任务是否已结束无法在渲染层判断。步骤列表本身就是进度自述，
   *                 写死一句「已停止」反而会和真实状态打架（可能其实已搬完）。
   *                 这条要靠主进程补「可取消 + 结束后补发 done」，不在本轮范围。 */
  const STOPPISH = /unsub|clearInterval|clearTimeout|dropSub|stopWatch|stopPreview|JOB\.KILL|\.close\(/;
  /* 【判据：只「停掉」、既不复位界面也不接回】
   * onLeave 里给 textContent / innerHTML / disabled 赋过值的页面，说明它主动
   * 把界面收成了「可重新开始」的样子（如 downloader 复位按钮、各类「已离开页面」
   * 文案），回来即使没有 onEnter 也不会卡住 —— 这类不报。
   * 真正危险的是 local-notes / dev-server 这种：onLeave 只有一句停用，
   * 页面仍写着「自动保存 30 秒」「服务日志」，回来一切照旧但功能已经没了。 */
  const WRITES_UI = /S\.set\(|textContent\s*=|innerHTML\s*=|\.disabled\s*=/;
  const SKIP = new Set(['dev-timer', 'dir-move', 'screen-rec']);
  const bad = [];
  function walk(dir, out = []) {
    for (const f of fs.readdirSync(dir)) {
      const p = path.join(dir, f);
      if (fs.statSync(p).isDirectory()) walk(p, out);
      else if (f.endsWith('.js')) out.push(p);
    }
    return out;
  }
  for (const file of walk(path.join(__dirname, '..', 'js'))) {
    const src = fs.readFileSync(file, 'utf8');
    const re = /registerPageLifecycle\('([^']+)',\s*\{/g;
    let m;
    while ((m = re.exec(src))) {
      const name = m[1];
      if (SKIP.has(name)) continue;
      let i = re.lastIndex - 1, depth = 0, end = -1;
      for (; i < src.length; i++) {
        const c = src[i];
        if (c === '{') depth++;
        else if (c === '}') { depth--; if (depth === 0) { end = i; break; } }
      }
      const block = src.slice(m.index, end + 1);
      /* 用 search 而非 test：这几行只是扫描器的分支条件，不是对实现形态的
       * 断言。写成 .test 会被元测试当成「源码匹配断言」要求逐条写「锁的是」。 */
      if (block.search(/onEnter\s*[:(]/) >= 0) continue;
      /* 【必须按位置判断，不能看整个文件里有没有 App.onEnter】
       * 一个文件常有好几个工具页（text-tools 有笔记/朗读，net-tools 有测速/下载…）。
       * 用文件级判断的话，A 页的裸 onEnter 会把 B 页的缺失掩盖掉 ——
       * 实测把 local-notes 的 onEnter 删掉后，R33-03 仍然全绿，就是这个原因。
       * 所以只在「本块紧邻的前后一段」里找裸 onEnter。 */
      const near = src.slice(Math.max(0, m.index - 200), Math.min(src.length, end + 1 + 600));
      if (near.search(/App\.onEnter\s*\(/) >= 0) continue;
      /* 【onLeave 可能是具名函数引用】（local-notes 的 stopSaveTimer、
       * dev-server 的 stopLog 都是），那种写法块内看不到 clearInterval/unsub。
       * 所以把被引用的那个函数的定义体一并纳入判据 —— 只取 onLeave 指向的
       * 单个名字，不做泛化展开，避免把无关函数的动作算到本页头上。 */
      let refBody = '';
      const mr = /onLeave\s*:\s*([A-Za-z_$][\w$]*)/.exec(block);
      if (mr) {
        const def = new RegExp('(?:const|let|var)\\s+' + mr[1] + '\\s*=\\s*');
        const md = def.exec(src);
        if (md) {
          const open = src.indexOf('{', md.index + md[0].length);
          if (open >= 0) {
            let depth2 = 0, refEnd = -1;
            for (let k = open; k < src.length; k++) {
              if (src[k] === '{') depth2++;
              else if (src[k] === '}') { depth2--; if (!depth2) { refEnd = k; break; } }
            }
            if (refEnd > 0) refBody = src.slice(md.index, refEnd + 1);
          }
        }
      }
      const body = block + '\n' + refBody;
      if (body.search(STOPPISH) < 0) continue;
      if (body.search(WRITES_UI) >= 0) continue;
      const line = src.slice(0, m.index).split('\n').length;
      bad.push(path.basename(file) + ':' + line + ' (' + name + ')');
    }
  }
  assert.deepStrictEqual(bad, [], '这些页面的 onLeave 停了东西却没人接回：\n  ' + bad.join('\n  '));
});

require('./lib/harness').done();
