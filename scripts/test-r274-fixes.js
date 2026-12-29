'use strict';
/* R274 夜间扩大审查的修复回归：
 *   1. 依赖安装页清单/检测并发刷新按轮次丢弃旧结果。
 * 源码统一用 readTree 读取，不增加 readSrc 计数。
 */
const assert = require('assert');
const { t, done, readTree } = require('./lib/harness');

const TOOLS = readTree('js/tools', { keepT: true });

t('R274-01 环境管理清单与检测加载按轮次守卫', () => {
  /* 锁的是：ENV.CATALOG 成功与失败都在新轮次开始后丢弃，旧清单不覆盖新清单。 */
  assert.ok(/async function loadCatalog\(force\) \{\s+const my = \+\+loadSeq;[\s\S]{0,260}?const next = await invoke\(Channels\.CHANNELS\.ENV\.CATALOG\);\s+if \(my !== loadSeq\)\s+return;\s+catalog = next;/.test(TOOLS),
    '环境清单 loadCatalog 缺少轮次守卫');
  assert.ok(/catch \(e\) \{\s+if \(my !== loadSeq\)\s+return;\s+listBox\.innerHTML = '';\s+listBox\.appendChild\(div\('card', div\('empty-tip', T\('读取失败：'\)/.test(TOOLS),
    '环境清单 loadCatalog 失败分支缺少轮次守卫');
  /* 锁的是：ENV.DETECT 返回与失败都按轮次丢弃，且写回检测卡片前复查轮次。 */
  assert.ok(/async function loadDetect\(force\) \{\s+const my = loadSeq;[\s\S]{0,260}?const next = \(await invoke\(Channels\.CHANNELS\.ENV\.DETECT, !!force\)\)\.detected \|\| \[\];\s+if \(my !== loadSeq\)\s+return;\s+detected = next;/.test(TOOLS),
    '环境检测 loadDetect 缺少轮次守卫');
  /* 锁的是：检测失败分支与最终写回都必须复查轮次，旧检测不能重绘。 */
  assert.ok(/catch \(e\) \{\s+if \(my !== loadSeq\)\s+return;\s+detected = \[\];/.test(TOOLS) &&
    /if \(my !== loadSeq\)\s+return;\s+drawDetect\(\);\s+draw\(\);/.test(TOOLS),
    '环境检测 loadDetect 失败或写回缺少轮次守卫');
});

done();