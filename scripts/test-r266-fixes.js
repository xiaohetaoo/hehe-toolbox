'use strict';
/* R266 夜间审查的修复回归：
 *   1. 本地笔记列表刷新按序号只认最新一次，并快照搜索词/标签；快速搜索、点标签、保存触发多轮刷新不再交错追加重复条目。
 *   2. 笔记保存排队串行落盘，写盘前记录旧文件名与内容快照，防自动/手动/离页保存交叉改名或互相覆盖状态。
 *   3. 保存收尾只更新仍是同一篇笔记的 curName/savedSnapshot，离页后不再弹跨页保存提示。
 *   4. 切笔记/新建/删除带导航序号，迟到的读盘或删除收尾不能覆盖用户后来打开的笔记。
 * 源码统一用 readTree 读取，不增加 readSrc 计数。
 */
const assert = require('assert');
const { t, done, readTree } = require('./lib/harness');

const TOOLS = readTree('js/tools');

t('R266-01 笔记列表刷新只认最新轮次并快照筛选条件', () => {
  /* 锁的是：refreshList 开头领取 listSeq 并快照搜索词/当前标签，避免并发刷新读可变 curTag/search。 */
  assert.ok(/const my = \+\+listSeq;\s+const q = searchIn\.value\.trim\(\)\.toLowerCase\(\);\s+const tagNow = curTag;/.test(TOOLS),
    '笔记列表刷新未领取序号或未快照搜索词/标签');
  /* 锁的是：LIST/READ_TEXT 返回后以及绘制前都按序号与页面存活守卫，旧轮次不再继续追加列表。 */
  assert.ok((TOOLS.match(/if \(my !== listSeq \|\| page\.isConnected === false\)\s+return(?: null)?;/g) || []).length >= 3,
    '笔记列表刷新异步返回后缺少序号/离页守卫');
  /* 锁的是：列表与标签栏等本轮数据齐全后再清空重画，旧轮次不会把新一轮清空成空白。 */
  assert.ok(/for \(const p of noteCache\.keys\(\)\)\s+if \(!alive\.has\(p\)\)\s+noteCache\.delete\(p\);\s+sideList\.innerHTML = '';\s+tagFilter\.innerHTML = '';/.test(TOOLS),
    '笔记列表未在数据齐全后统一重画列表与标签栏');
});

t('R266-02 笔记保存排队串行并记录写盘起点', () => {
  /* 锁的是：save 经 saveChain 串行执行 saveNow，自动/手动/离页保存不再并发交叉写盘。 */
  assert.ok(/const run = saveChain\.then\(\(\) => saveNow\(opts\)\);\s+saveChain = run\.catch\(\(\) => \{\s*\}\);/.test(TOOLS),
    '笔记保存未走队列串行');
  /* 锁的是：写盘前同步记录旧文件名与内容快照，收尾不以被切走的实时状态为准。 */
  assert.ok(/const prevName = curName;\s+const snap = snapshot\(\);/.test(TOOLS),
    '笔记保存未记录写盘起点文件名/快照');
  /* 锁的是：改名保存的旧副本删除使用 prevName，不用实时 curName 误删后来打开的笔记。 */
  assert.ok(/if \(prevName && String\(prevName\)\.toLowerCase\(\) !== name\.toLowerCase\(\)\) \{\s+await invoke\(Channels\.CHANNELS\.FS\.DELETE, notesDir \+ '\/' \+ prevName\)/.test(TOOLS),
    '笔记保存删旧副本仍读实时 curName');
});

t('R266-03 笔记保存收尾只更新同一篇且离页不弹跨页提示', () => {
  /* 锁的是：仅当 curName 仍是写盘前那篇时才更新文件名与已保存快照。 */
  assert.ok(/if \(curName === prevName\) \{\s+curName = name;\s+savedSnapshot = snap;\s+\}/.test(TOOLS),
    '笔记保存收尾会覆盖用户后来切换的笔记状态');
  /* 锁的是：保存成功提示与列表刷新只在页面仍存活时触发。 */
  assert.ok(TOOLS.includes('function noteUiAlive() { return page.isConnected !== false; }')
    && /if \(!quiet && noteUiAlive\(\)\) \{\s+toast\('已保存', 'success', 1200\);\s+refreshList\(\);/.test(TOOLS),
    '笔记保存提示缺少离页守卫');
});

t('R266-04 笔记打开/新建/删除带导航序号防止迟到覆盖', () => {
  /* 锁的是：openNote 读盘前领取 navSeq，读盘返回过期直接放弃，不覆盖后点开的笔记。 */
  assert.ok(/const my = \+\+navSeq;\s+try \{\s+const r = await invoke\(Channels\.CHANNELS\.FS\.READ_TEXT, n\.path\);\s+if \(my !== navSeq\)\s+return;/.test(TOOLS),
    '笔记打开读盘后未按导航序号守卫');
  /* 锁的是：新建清空编辑器也递增 navSeq，作废在飞的旧笔记读盘。 */
  assert.ok(/if \(!\(await confirmDiscard\(\)\)\)\s+return;\s+navSeq\+\+;\s+curName = null;/.test(TOOLS),
    '笔记新建未作废在飞的打开请求');
  /* 锁的是：删除期间用户已切走时，删除完成不再清空当前编辑区。 */
  assert.ok(/const my = \+\+navSeq;[\s\S]{0,900}if \(my !== navSeq\) \{\s+refreshList\(\);\s+return;\s+\}/.test(TOOLS),
    '笔记删除收尾未检查导航序号');
});

done();