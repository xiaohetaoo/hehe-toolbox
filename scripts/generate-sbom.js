'use strict';
/* 生成 CycloneDX 1.5 JSON 软件物料清单（SBOM），零第三方依赖。
 *
 * 数据源：package-lock.json 的 packages 表（lockfileVersion 3）+ 本机
 * node_modules 下各包的 package.json（取 license）。不扫描网络、不执行安装。
 * 默认只收录生产依赖（package-lock 中 dev:true 的条目跳过），--all 才包含开发依赖。
 * 输出按包名与版本排序、serialNumber 由内容哈希推导，固定时间戳时结果可复现。
 *
 * 用法：
 *   node scripts/generate-sbom.js
 *   node scripts/generate-sbom.js --all --out dist/sbom-all.cdx.json
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');

function sha256Hex(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function deterministicUuid(seed) {
  const h = sha256Hex(seed);
  return 'urn:uuid:' + h.slice(0, 8) + '-' + h.slice(8, 12) + '-5' + h.slice(13, 16)
    + '-' + ((parseInt(h.slice(16, 17), 16) & 3) | 8).toString(16) + h.slice(17, 20)
    + '-' + h.slice(20, 32);
}

function packageNameFromPath(key, entry) {
  if (entry && typeof entry.name === 'string' && entry.name) return entry.name;
  const m = /node_modules\/((?:@[^/]+\/)?[^/]+)$/.exec(key);
  return m ? m[1] : key.replace(/^.*node_modules\//, '');
}

function readInstalledLicense(rootDir, key) {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, key, 'package.json'), 'utf8'));
    const lic = pkg.license;
    if (typeof lic === 'string' && lic) return lic;
    if (lic && typeof lic === 'object' && typeof lic.type === 'string') return lic.type;
  } catch (e) { /* 未安装的可选依赖没有 package.json，退回锁文件字段 */ }
  return '';
}

function integrityHashes(integrity) {
  if (typeof integrity !== 'string' || !integrity) return [];
  const out = [];
  for (const part of integrity.trim().split(/\s+/)) {
    const m = /^(sha512|sha384|sha256|sha1)-([A-Za-z0-9+/=]+)$/.exec(part);
    if (!m) continue;
    const alg = { sha512: 'SHA-512', sha384: 'SHA-384', sha256: 'SHA-256', sha1: 'SHA-1' }[m[1]];
    try {
      const hex = Buffer.from(m[2], 'base64').toString('hex');
      if (/^[0-9a-f]+$/i.test(hex) && hex.length) out.push({ alg, content: hex.toLowerCase() });
    } catch (e) { /* 忽略畸形 integrity 字段 */ }
  }
  return out;
}

function purlFor(name, version) {
  return 'pkg:npm/' + encodeURIComponent(name) + '@' + encodeURIComponent(version);
}

function collectComponents(lock, rootDir, includeDev) {
  const packages = (lock && lock.packages) || {};
  const byKey = new Map();
  for (const [key, entry] of Object.entries(packages)) {
    if (!key || !entry || typeof entry !== 'object') continue;
    if (!key.includes('node_modules/')) continue;
    if (!entry.version) continue;
    if (!includeDev && entry.dev === true) continue;
    const name = packageNameFromPath(key, entry);
    const version = String(entry.version);
    const refKey = name + '@' + version;
    if (byKey.has(refKey)) continue;
    const comp = {
      type: 'library',
      'bom-ref': refKey,
      name,
      version,
      purl: purlFor(name, version),
      scope: entry.optional === true ? 'optional' : 'required',
    };
    if (entry.dev === true) comp.properties = [{ name: 'hehe:devDependency', value: 'true' }];
    const lic = typeof entry.license === 'string' && entry.license
      ? entry.license : readInstalledLicense(rootDir, key);
    if (lic) comp.licenses = [{ license: { id: lic } }];
    const hashes = integrityHashes(entry.integrity);
    if (hashes.length) comp.hashes = hashes;
    if (entry.resolved) comp.externalReferences = [{ type: 'distribution', url: String(entry.resolved) }];
    byKey.set(refKey, comp);
  }
  return [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
}

function topLevelRuntimeRefs(lock, includeDev) {
  const pkg = (lock && lock.packages && lock.packages['']) || {};
  const deps = Object.assign({}, pkg.dependencies || {}, includeDev ? (pkg.devDependencies || {}) : {});
  const out = [];
  for (const name of Object.keys(deps).sort()) {
    const key = 'node_modules/' + name;
    const entry = lock.packages[key];
    if (entry && entry.version) out.push(name + '@' + entry.version);
  }
  return out;
}

function resolveTimestamp() {
  if (process.env.SOURCE_DATE_EPOCH) {
    const n = Number(process.env.SOURCE_DATE_EPOCH);
    if (Number.isFinite(n) && n > 0) return new Date(n * 1000).toISOString();
  }
  try {
    const iso = execFileSync('git', ['log', '-1', '--format=%cI'], {
      cwd: ROOT, encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (iso) return new Date(iso).toISOString();
  } catch (e) { /* 非 git 副本退回当前时间 */ }
  return new Date().toISOString();
}

function buildSbom(opts) {
  const o = opts || {};
  const rootDir = o.rootDir || ROOT;
  const lock = o.lock || JSON.parse(fs.readFileSync(path.join(rootDir, 'package-lock.json'), 'utf8'));
  const pkg = o.pkg || JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  const includeDev = !!o.includeDev;
  const timestamp = o.timestamp || resolveTimestamp();
  const components = collectComponents(lock, rootDir, includeDev);
  const rootRef = pkg.name + '@' + pkg.version;
  const serialNumber = deterministicUuid(JSON.stringify({
    name: pkg.name, version: pkg.version, includeDev, components,
  }));
  const electronDep = (lock.packages && lock.packages['node_modules/electron'] && lock.packages['node_modules/electron'].version) || '';
  const doc = {
    bomFormat: 'CycloneDX',
    specVersion: '1.5',
    serialNumber,
    version: 1,
    metadata: {
      timestamp,
      tools: { components: [{ type: 'application', name: 'hehe-sbom-generator', version: pkg.version }] },
      component: {
        type: 'application',
        'bom-ref': rootRef,
        name: pkg.name,
        version: pkg.version,
        description: pkg.description || '',
        licenses: [{ license: { id: pkg.license || 'UNLICENSED' } }],
        properties: [
          { name: 'hehe:productName', value: String(pkg.productName || pkg.name) },
          { name: 'hehe:electronVersion', value: electronDep || 'unknown' },
          { name: 'hehe:includeDevDependencies', value: includeDev ? 'true' : 'false' },
        ],
      },
    },
    components,
    dependencies: [{
      ref: rootRef,
      dependsOn: topLevelRuntimeRefs(lock, includeDev),
    }].concat(components.map((c) => ({ ref: c['bom-ref'] }))),
  };
  return doc;
}

function parseArgs(argv) {
  const out = { includeDev: false, outPath: path.join(ROOT, 'dist', 'sbom.cdx.json') };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--all') out.includeDev = true;
    else if (argv[i] === '--out' && argv[i + 1]) { out.outPath = path.resolve(argv[++i]); }
  }
  return out;
}

if (require.main === module) {
  try {
    const args = parseArgs(process.argv.slice(2));
    const doc = buildSbom({ includeDev: args.includeDev });
    fs.mkdirSync(path.dirname(args.outPath), { recursive: true });
    fs.writeFileSync(args.outPath, JSON.stringify(doc, null, 2) + '\n', 'utf8');
    console.log('已生成 SBOM：' + args.outPath + '（' + doc.components.length + ' 个组件，开发依赖'
      + (args.includeDev ? '已包含' : '已排除') + '）');
  } catch (e) {
    console.error('SBOM 生成失败：' + (e && e.message || e));
    process.exit(1);
  }
}

module.exports = { buildSbom, collectComponents, integrityHashes, deterministicUuid, resolveTimestamp };