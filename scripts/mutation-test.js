'use strict';
/* R331 轻量变异测试：验证关键安全断言真的能抓住行为退化。
 *
 * 设计取舍：
 * - 不修改磁盘上的源码，只通过 scripts/lib/mutate-preload.js 在子进程
 *   Module._extensions 里替换目标模块的一段源码，子进程退出后无残留。
 * - 每个变异体必须是「单点、语法合法、改变一项安全判定」的替换；锚点缺失
 *   视为基础设施错误（exit 2），与「测试失败杀掉变异体」区分开。
 * - 退出码：0 全部被杀死；1 有存活变异体或测试异常；2 锚点缺失。
 */
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const PRELOAD = path.join(__dirname, 'lib', 'mutate-preload.js');

const MUTANTS = [
  {
    id: 'M1',
    desc: '归档预检不再拦截 UNC 路径条目',
    file: 'lib/archive-guard.js',
    from: "if (name.startsWith('//')) {",
    to: 'if (false) {',
    test: 'scripts/test-archive-guard.js'
  },
  {
    id: 'M2',
    desc: '归档预检不再拦截 .. 路径穿越',
    file: 'lib/archive-guard.js',
    from: "if (segs.some((s) => s === '..')) {",
    to: 'if (false) {',
    test: 'scripts/test-archive-guard.js'
  },
  {
    id: 'M3',
    desc: '归档预检不再限制条目数量上限',
    file: 'lib/archive-guard.js',
    from: 'if (list.length > L.maxEntries) {',
    to: 'if (false) {',
    test: 'scripts/test-archive-guard.js'
  },
  {
    id: 'M4',
    desc: 'IPC 参数守卫不再拒绝原型污染键',
    file: 'lib/ipc-arg-guard.js',
    from: "throw new Error('参数包含非法键：' + k);",
    to: "void 0;",
    test: 'scripts/test-ipc-arg-specs.js'
  },
  {
    id: 'M5',
    desc: 'IPC 参数守卫不再检查参数个数上限',
    file: 'lib/ipc-arg-guard.js',
    from: "return '参数个数过多';",
    to: "return '';",
    test: 'scripts/test-ipc-arg-specs.js'
  },
  {
    id: 'M6',
    desc: 'IPC 参数守卫不再拒绝非有限数字',
    file: 'lib/ipc-arg-guard.js',
    from: "throw new Error(label + ' 必须是有限数字');",
    to: "void 0;",
    test: 'scripts/test-ipc-arg-specs.js'
  },
  {
    id: 'M7',
    desc: '文件名校验不再拒绝路径分隔符',
    file: 'lib/path-guard.js',
    from: "if (/[\\\\/]/.test(name))",
    to: "if (false)",
    test: 'scripts/test-path-guard.js'
  },
  { id: 'M8', desc: '事务重命名不再拒绝相对路径', file: 'lib/fs-tx.js',
    from: 'if (!path.isAbsolute(from) || !path.isAbsolute(to))',
    to: 'if (false)', test: 'scripts/test-fs-tx.js' },
  { id: 'M9', desc: '事务重命名不再拒绝跨目录移动', file: 'lib/fs-tx.js',
    from: 'if (norm(path.dirname(rf)) !== norm(path.dirname(rt)))',
    to: 'if (false)', test: 'scripts/test-fs-tx.js' },
  { id: 'M10', desc: '事务预检不再拦截计划外已存在的目标', file: 'lib/fs-tx.js',
    from: "if (!sources.has(norm(rt)) && await pathExists(rt))",
    to: "if (false)", test: 'scripts/test-fs-tx.js' },
  { id: 'M11', desc: '事务预检不再检查重复目标路径', file: 'lib/fs-tx.js',
    from: 'if (seenTo.has(norm(rt)))', to: 'if (false)', test: 'scripts/test-fs-tx.js' },
  { id: 'M12', desc: '暂存失败后不再撤回已暂存文件', file: 'lib/fs-tx.js',
    from: "await restoreStaged(records, restoreFailures);",
    to: "await Promise.resolve(records, restoreFailures);", test: 'scripts/test-fs-tx.js' },
  { id: 'M13', desc: '提交失败后不再回滚已提交/已暂存项', file: 'lib/fs-tx.js',
    from: "const { restoreFailures, unresolved } = await rollback(records);",
    to: "const restoreFailures = [], unresolved = records.filter((r) => r.state === 'staged' || r.state === 'committed');",
    test: 'scripts/test-fs-tx.js' },
  { id: 'M14', desc: '恢复不再跳过 pending 记录（旧缺陷：把别人的源文件当已提交改回去）', file: 'lib/fs-tx.js',
    from: "if (!r.from || r.state === 'restored' || r.state === 'pending')",
    to: "if (!r.from || r.state === 'restored')",
    test: 'scripts/test-fs-tx.js' },
  { id: 'M14c', desc: '已提交记录同时残留 tmp 且原路径为空时，恢复不再先还原 to→from', file: 'lib/fs-tx.js',
    from: "绝不只报歧义而让原路径缺失；tmp 原样保留。 */\n            if (!ex.from) {",
    to: "绝不只报歧义而让原路径缺失；tmp 原样保留。 */\n            if (false) {",
    test: 'scripts/test-fs-tx.js' },
  { id: 'M14g', desc: '回滚受阻的 blocked 项不写回事务日志（重启后丢失暂存文件映射）', file: 'lib/fs-tx.js',
    from: "unresolved: records.filter((r) => r.state === 'staged' || r.state === 'committed' || r.state === 'blocked'),",
    to: "unresolved: records.filter((r) => r.state === 'staged' || r.state === 'committed'),",
    test: 'scripts/test-fs-tx.js' },
  { id: 'M14d', desc: '回滚还原已提交项时不再检查目标 from 是否被占用（会覆盖交换/链式目标）', file: 'lib/fs-tx.js',
    from: "occupied = await pathExists(rec.from);",
    to: "occupied = false;",
    test: 'scripts/test-fs-tx.js' },
  { id: 'M14f', desc: '交换/链式回滚时不再把成环的已提交项挪回暂存名', file: 'lib/fs-tx.js',
    from: "const parkOk = await parkOneCommitted(pending, blocked, restoreFailures);",
    to: "const parkOk = false;", test: 'scripts/test-fs-tx.js' },
  { id: 'M15', desc: '文件名校验不再拒绝结尾点/空格', file: 'lib/path-guard.js',
    from: "if (/[. ]$/.test(name))",
    to: "if (false)",
    test: 'scripts/test-path-guard.js' },
  { id: 'M16', desc: '文件名校验不再拒绝 Windows 保留设备名', file: 'lib/path-guard.js',
    from: "if (exports.DEVICE_NAMES.has(base))",
    to: "if (false)",
    test: 'scripts/test-path-guard.js' },
  { id: 'M17', desc: '文件名校验不再拒绝 NTFS ADS 冒号', file: 'lib/path-guard.js',
    from: "if (name.includes(':'))",
    to: "if (false)",
    test: 'scripts/test-path-guard.js' },
  { id: 'M18', desc: 'CSV 导出不再中和公式注入前缀', file: 'lib/csv-table.js',
    from: `return FORMULA_TRIGGER.test(s) ? "'" + s : s;`, to: 'return s;', test: 'scripts/test-csv-formula.js' },
  { id: 'M19', desc: 'IPC 参数守卫不再限制超长字符串', file: 'lib/ipc-arg-guard.js',
    from: "throw new Error(label + ' 字符串过长');",
    to: "void 0;", test: 'scripts/test-ipc-arg-specs.js' },
  { id: 'M20', desc: 'IPC 参数守卫不再限制超大数组', file: 'lib/ipc-arg-guard.js',
    from: "throw new Error(label + ' 项数过多');",
    to: "void 0;", test: 'scripts/test-ipc-arg-specs.js' }
];

function runMutant(m) {
  const env = Object.assign({}, process.env, {
    HEHE_MUTATE_FILE: m.file,
    HEHE_MUTATE_FROM: m.from,
    HEHE_MUTATE_TO: m.to
  });
  const timeout = Number(process.env.HEHE_MUTATION_TIMEOUT_MS || 120000);
  const r = spawnSync(process.execPath, ['-r', PRELOAD, m.test], {
    cwd: ROOT,
    env,
    encoding: 'utf8',
    timeout,
    maxBuffer: 16 * 1024 * 1024
  });
  const out = String(r.stdout || '') + String(r.stderr || '');
  if (r.error) return { status: 'error', detail: r.error.message };
  if (/^MUTATION_ANCHOR_MISSING /m.test(out) || r.status === 2) {
    return { status: 'error', detail: '锚点缺失（实现已改动，请同步更新变异体）' };
  }
  if (r.status === 0) return { status: 'survived', detail: '测试退出码 0，未发现行为退化' };
  if (r.status === 1) return { status: 'killed', detail: '测试按预期失败' };
  return { status: 'error', detail: '异常退出码 ' + r.status + '：' + out.trim().split('\n').slice(-3).join(' | ') };
}

function main() {
  console.log('变异测试开始：' + MUTANTS.length + ' 个变异体');
  let killed = 0;
  let survived = 0;
  let errors = 0;
  const rows = [];
  for (const m of MUTANTS) {
    const r = runMutant(m);
    rows.push(Object.assign({ id: m.id, desc: m.desc, test: m.test }, r));
    if (r.status === 'killed') killed++;
    else if (r.status === 'survived') survived++;
    else errors++;
    console.log((r.status === 'killed' ? 'KILLED  ' : r.status === 'survived' ? 'SURVIVED' : 'ERROR   ') +
      ' ' + m.id + ' ' + m.desc + ' -> ' + r.detail);
  }
  const score = killed / MUTANTS.length * 100;
  console.log('变异测试结果：killed=' + killed + ' survived=' + survived + ' error=' + errors +
    ' score=' + score.toFixed(1) + '%');
  if (survived || errors) {
    if (process.env.HEHE_MUTATION_JSON) {
      console.log(JSON.stringify({ rows, killed, survived, errors, score }, null, 2));
    }
    process.exit(1);
  }
  if (process.env.HEHE_MUTATION_JSON) {
    console.log(JSON.stringify({ rows, killed, survived, errors, score }, null, 2));
  }
}

if (require.main === module) main();
module.exports = { MUTANTS };