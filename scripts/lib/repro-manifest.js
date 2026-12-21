'use strict';
/* 可复现构建清单：对固定文件列表计算内容哈希，顺序固定、不含时间戳与绝对路径。
 * 同一份源码在两个时间/两个目录构建，清单必须完全一致。 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function sha256File(file) {
  const h = crypto.createHash('sha256');
  h.update(fs.readFileSync(file));
  return h.digest('hex');
}

function normalizeRel(root, file) {
  return path.relative(root, file).split(path.sep).join('/');
}

function buildManifest(rootDir, relFiles) {
  const root = path.resolve(rootDir);
  const files = [...new Set(relFiles.map((f) => String(f).replace(/\\/g, '/')))].sort();
  const entries = files.map((rel) => {
    const abs = path.resolve(root, rel);
    if (!abs.startsWith(root + path.sep) && abs !== root) throw new Error('清单路径越界：' + rel);
    const buf = fs.readFileSync(abs);
    return {
      path: rel,
      bytes: buf.length,
      sha256: crypto.createHash('sha256').update(buf).digest('hex'),
    };
  });
  const agg = crypto.createHash('sha256');
  for (const e of entries) agg.update(e.path + '\0' + e.bytes + '\0' + e.sha256 + '\n');
  return { algorithm: 'sha256', files: entries, aggregate: agg.digest('hex') };
}

function diffManifests(a, b) {
  const out = [];
  const mapA = new Map((a && a.files || []).map((e) => [e.path, e]));
  const mapB = new Map((b && b.files || []).map((e) => [e.path, e]));
  for (const p of [...new Set([...mapA.keys(), ...mapB.keys()])].sort()) {
    const ea = mapA.get(p), eb = mapB.get(p);
    if (!ea || !eb) out.push(p + ': ' + (ea ? '第二次构建缺失' : '第一次构建缺失'));
    else if (ea.sha256 !== eb.sha256 || ea.bytes !== eb.bytes) out.push(p + ': 内容不一致');
  }
  return out;
}

function manifestEquals(a, b) {
  return !!a && !!b && a.aggregate === b.aggregate && diffManifests(a, b).length === 0;
}

module.exports = { sha256File, normalizeRel, buildManifest, diffManifests, manifestEquals };