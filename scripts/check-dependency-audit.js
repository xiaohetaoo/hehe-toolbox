'use strict';
/* 依赖审计门禁：npm audit --omit=dev 的所有 high/critical 告警都必须命中
 * docs/security/dependency-audit-waivers.json 中未过期、版本匹配的显式豁免，
 * 否则退出码非 0。moderate/low 默认只告警；加 --strict-moderate 时也失败。
 *
 * 用法：
 *   node scripts/check-dependency-audit.js
 *   node scripts/check-dependency-audit.js --input audit.json --today 2026-12-21
 *   node scripts/check-dependency-audit.js --strict-moderate
 */
const fs = require('fs');
const path = require('path');
const cp = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_WAIVERS = path.join(ROOT, 'docs', 'security', 'dependency-audit-waivers.json');
const DEFAULT_REGISTRY = process.env.HEHE_NPM_AUDIT_REGISTRY || 'https://registry.npmjs.org';
const SEV_RANK = { info: 0, low: 1, moderate: 2, high: 3, critical: 4 };

function validDate(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'));
}

function todayIso(override) {
  if (override) return override;
  return new Date().toISOString().slice(0, 10);
}

function loadLockVersion(lock, packageName) {
  const packages = (lock && lock.packages) || {};
  const direct = packages['node_modules/' + packageName];
  if (direct && direct.version) return String(direct.version);
  for (const key of Object.keys(packages).sort()) {
    if (key.endsWith('/node_modules/' + packageName) && packages[key] && packages[key].version) {
      return String(packages[key].version);
    }
  }
  return '';
}

function validateWaivers(doc, today) {
  const errors = [];
  if (!doc || !Array.isArray(doc.waivers)) return { errors: ['豁免文件缺少 waivers 数组'], waivers: [] };
  const waivers = [];
  for (let i = 0; i < doc.waivers.length; i++) {
    const w = doc.waivers[i] || {};
    const tag = 'waiver[' + i + '] ' + (w.package || '(缺少 package)');
    if (typeof w.package !== 'string' || !w.package.trim()) errors.push(tag + '：package 必须是非空字符串');
    if (!Array.isArray(w.versions) || !w.versions.length || w.versions.some((v) => typeof v !== 'string' || !v)) {
      errors.push(tag + '：versions 必须是非空字符串数组');
    }
    if (!Object.prototype.hasOwnProperty.call(SEV_RANK, w.maxSeverity)) {
      errors.push(tag + '：maxSeverity 非法（应为 info/low/moderate/high/critical）');
    }
    if (!validDate(w.expires)) errors.push(tag + '：expires 必须是 YYYY-MM-DD 日期');
    else if (w.expires < today) errors.push(tag + '：豁免已于 ' + w.expires + ' 过期');
    if (!validDate(w.reviewed)) errors.push(tag + '：reviewed 必须是 YYYY-MM-DD 复查日期');
    else if (w.reviewed > today) errors.push(tag + '：reviewed 不能晚于今天');
    if (!validDate(w.reviewBy)) errors.push(tag + '：reviewBy 必须是 YYYY-MM-DD 下次复查日期');
    else {
      if (w.reviewBy < today) errors.push(tag + '：已超过下次复查日期 ' + w.reviewBy + '，请重新复核并更新豁免');
      if (validDate(w.expires) && w.reviewBy > w.expires) errors.push(tag + '：reviewBy 不能晚于 expires');
    }
    if (typeof w.reason !== 'string' || w.reason.trim().length < 10) errors.push(tag + '：reason 过短，需写明为何暂不修复');
    if (typeof w.mitigation !== 'string' || w.mitigation.trim().length < 5) errors.push(tag + '：mitigation 过短，需写明缓解措施');
    waivers.push(w);
  }
  return { errors, waivers };
}

function waiverMatches(w, pkgName, severity, lockVersion) {
  if (w.package !== pkgName) return false;
  if ((SEV_RANK[severity] || 0) > (SEV_RANK[w.maxSeverity] || 0)) return false;
  const versions = Array.isArray(w.versions) ? w.versions : [];
  if (versions.includes('*')) return true;
  return !!lockVersion && versions.includes(lockVersion);
}

/**
 * 纯函数：评估一份 npm audit JSON 报告。
 * @param {any} report npm audit --json 解析后的对象
 * @param {{waivers:Array<any>}} waiverDoc 豁免文件内容
 * @param {{today?:string, lock?:any, strictModerate?:boolean}} [opts]
 */
function evaluateAudit(report, waiverDoc, opts) {
  const o = opts || {};
  const today = todayIso(o.today);
  const lock = o.lock || { packages: {} };
  const errors = [];
  const waived = [];
  const warnings = [];
  const unwaived = [];
  if (!report || typeof report !== 'object' || typeof report.auditReportVersion !== 'number'
      || !report.vulnerabilities || typeof report.vulnerabilities !== 'object') {
    return { ok: false, errors: ['不是有效的 npm audit JSON 报告（缺少 auditReportVersion / vulnerabilities）'], waived, warnings, unwaived };
  }
  const v = validateWaivers(waiverDoc, today);
  errors.push(...v.errors);
  const waivers = v.waivers;

  for (const pkgName of Object.keys(report.vulnerabilities).sort()) {
    const item = report.vulnerabilities[pkgName] || {};
    const severity = String(item.severity || 'info').toLowerCase();
    const rank = SEV_RANK[severity] == null ? 0 : SEV_RANK[severity];
    const lockVersion = loadLockVersion(lock, pkgName);
    const finding = {
      package: pkgName,
      severity,
      installedVersion: lockVersion,
      range: item.range || '',
      direct: !!item.isDirect,
      fixAvailable: item.fixAvailable || null,
    };
    if (rank < 2) continue;
    const matched = waivers.find((w) => waiverMatches(w, pkgName, severity, lockVersion));
    if (matched) {
      waived.push(Object.assign({}, finding, { expires: matched.expires, reason: matched.reason }));
    } else if (rank >= 3) {
      unwaived.push(finding);
      errors.push('未豁免的 ' + severity + ' 告警：' + pkgName + '@' + (lockVersion || '?')
        + '（' + (finding.range || '版本范围未知') + '）');
    } else {
      warnings.push(finding);
      if (o.strictModerate) errors.push('严格模式下未豁免的 ' + severity + ' 告警：' + pkgName);
    }
  }
  for (const w of waivers) {
    const used = waived.some((x) => x.package === w.package);
    if (!used) warnings.push({ package: w.package, severity: 'stale-waiver', note: '当前审计结果未命中该豁免，可考虑清理' });
  }
  return { ok: errors.length === 0, errors, waived, warnings, unwaived };
}

function parseArgs(argv) {
  const out = {
    waiversPath: DEFAULT_WAIVERS,
    registry: DEFAULT_REGISTRY,
    inputPath: '',
    today: '',
    strictModerate: false,
    quiet: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--waivers' && argv[i + 1]) out.waiversPath = path.resolve(argv[++i]);
    else if (a === '--registry' && argv[i + 1]) out.registry = argv[++i];
    else if (a === '--input' && argv[i + 1]) out.inputPath = path.resolve(argv[++i]);
    else if (a === '--today' && argv[i + 1]) out.today = argv[++i];
    else if (a === '--strict-moderate') out.strictModerate = true;
    else if (a === '--quiet') out.quiet = true;
  }
  return out;
}

function readAudit(args) {
  if (args.inputPath) {
    return { report: JSON.parse(fs.readFileSync(args.inputPath, 'utf8')), source: args.inputPath };
  }
  const r = cp.spawnSync(
    process.platform === 'win32' ? 'npm.cmd' : 'npm',
    ['audit', '--omit=dev', '--json', '--registry=' + args.registry],
    { cwd: ROOT, encoding: 'utf8', timeout: 120000, shell: process.platform === 'win32' }
  );
  const stdout = String(r.stdout || '').trim();
  const start = stdout.indexOf('{');
  if (start >= 0) {
    try {
      const parsed = JSON.parse(stdout.slice(start));
      if (parsed && typeof parsed.auditReportVersion === 'number') return { report: parsed, source: 'npm audit' };
    } catch (e) { /* 交由下方统一报错 */ }
  }
  const detail = (String(r.stderr || '') + ' ' + stdout).trim().slice(0, 500);
  return { report: null, error: 'npm audit 未返回有效 JSON（退出码 ' + r.status + '）：' + detail };
}

function formatResult(result) {
  const lines = [];
  if (!result.ok) {
    lines.push('FAIL  依赖审计门禁未通过');
    for (const e of result.errors) lines.push('  · ' + e);
  } else {
    lines.push('PASS  依赖审计门禁通过');
  }
  if (result.waived.length) {
    lines.push('  已豁免 ' + result.waived.length + ' 项：');
    for (const w of result.waived) lines.push('  · ' + w.severity + ' ' + w.package + '@' + (w.installedVersion || '?') + '（到期 ' + w.expires + '）');
  }
  if (result.warnings.length) {
    lines.push('  提示 ' + result.warnings.length + ' 项：');
    for (const w of result.warnings) {
      if (w.severity === 'stale-waiver') lines.push('  · 未使用的豁免：' + w.package);
      else lines.push('  · 未豁免但默认放行的 ' + w.severity + '：' + w.package + '@' + (w.installedVersion || '?'));
    }
  }
  return lines.join('\n');
}

if (require.main === module) {
  const args = parseArgs(process.argv.slice(2));
  let result;
  try {
    const waiverDoc = JSON.parse(fs.readFileSync(args.waiversPath, 'utf8'));
    const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
    const audit = readAudit(args);
    if (audit.error) {
      result = { ok: false, errors: [audit.error], waived: [], warnings: [], unwaived: [] };
    } else {
      result = evaluateAudit(audit.report, waiverDoc, {
        today: args.today || undefined,
        lock,
        strictModerate: args.strictModerate,
      });
    }
  } catch (e) {
    result = { ok: false, errors: ['运行审计门禁失败：' + (e && e.message || e)], waived: [], warnings: [], unwaived: [] };
  }
  console.log(args.quiet ? formatResult(result).split('\n')[0] : formatResult(result));
  process.exit(result.ok ? 0 : 1);
}

module.exports = { evaluateAudit, validateWaivers, loadLockVersion, waiverMatches, parseArgs, formatResult };