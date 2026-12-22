'use strict';
/* 门禁：src-node/ 的 TypeScript 编译产物必须与源码一致。
 * 与 scripts/build-ts.js --check 等价，额外检查转译器自身能正常解析每个源文件。 */
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
try {
  execFileSync(process.execPath, [path.join(__dirname, 'build-ts.js'), '--check'], { cwd: ROOT, stdio: 'inherit' });
} catch (e) {
  process.exit(typeof e.status === 'number' ? e.status : 1);
}