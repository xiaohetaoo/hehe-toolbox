'use strict';
/* SBOM 生成器与依赖审计门禁的行为测试。
 * 审计部分使用构造的报告，不依赖外网与 npm registry。
 */
const assert = require('assert');
const { t, done } = require('./lib/harness');
const { buildSbom } = require('./generate-sbom');
const { evaluateAudit, validateWaivers } = require('./check-dependency-audit');
const waivers = require('../docs/security/dependency-audit-waivers.json');
const lock = require('../package-lock.json');
const pkg = require('../package.json');

const TODAY = '2026-12-23';

function reportWith(vulns) {
  return { auditReportVersion: 2, vulnerabilities: vulns };
}

function vuln(severity, extra) {
  return Object.assign({ severity, range: '*', via: [], effects: [], fixAvailable: false }, extra || {});
}

t('SB1 生产 SBOM 包含运行依赖、排除纯开发依赖且结构完整', () => {
  const doc = buildSbom({ includeDev: false, timestamp: '2026-12-21T00:00:00.000Z' });
  assert.strictEqual(doc.bomFormat, 'CycloneDX');
  assert.strictEqual(doc.specVersion, '1.5');
  assert.strictEqual(doc.metadata.component.name, pkg.name);
  assert.strictEqual(doc.metadata.component.version, pkg.version);
  const names = new Set(doc.components.map((c) => c.name));
  for (const required of Object.keys(pkg.dependencies)) {
    assert.ok(names.has(required), '缺少运行依赖组件：' + required);
  }
  assert.ok(!names.has('electron'), '默认不应包含 devDependencies 的 electron');
  assert.ok(!names.has('eslint'), '默认不应包含 devDependencies 的 eslint');
  const seen = new Set();
  for (const c of doc.components) {
    assert.ok(c.type === 'library' && c.name && c.version, '组件字段不完整：' + JSON.stringify(c));
    assert.ok(/^pkg:npm\/.+@.+/.test(c.purl), 'purl 格式异常：' + c.purl);
    const ref = c.name + '@' + c.version;
    assert.ok(!seen.has(ref), '组件重复：' + ref);
    seen.add(ref);
    if (c.hashes) {
      for (const h of c.hashes) {
        assert.ok(/^SHA-(256|384|512|1)$/.test(h.alg), '哈希算法异常：' + h.alg);
        assert.ok(/^[0-9a-f]+$/.test(h.content), '哈希内容不是十六进制：' + h.content);
      }
    }
  }
  assert.ok(doc.dependencies.some((d) => d.ref === doc.metadata.component['bom-ref'] && d.dependsOn.length > 0));
});

t('SB2 --all 包含开发依赖，且同一内容的 serialNumber 可复现', () => {
  const a = buildSbom({ includeDev: true, timestamp: '2026-12-21T00:00:00.000Z' });
  const b = buildSbom({ includeDev: true, timestamp: '2026-12-21T00:00:00.000Z' });
  const prod = buildSbom({ includeDev: false, timestamp: '2026-12-21T00:00:00.000Z' });
  assert.deepStrictEqual(a, b, '相同输入应产生逐字相同的 SBOM');
  assert.ok(a.components.length > prod.components.length, '--all 应多于生产组件');
  const names = new Set(a.components.map((c) => c.name));
  assert.ok(names.has('electron') && names.has('eslint') && names.has('typescript'));
  assert.notStrictEqual(a.serialNumber, prod.serialNumber, '内容不同时 serialNumber 应变化');
  assert.ok(/^urn:uuid:[0-9a-f-]{36}$/.test(a.serialNumber));
});

t('SB3 SBOM 元数据记录 Electron 版本与开发依赖开关', () => {
  const doc = buildSbom({ includeDev: false, timestamp: '2026-12-21T00:00:00.000Z' });
  const props = Object.fromEntries(doc.metadata.component.properties.map((p) => [p.name, p.value]));
  assert.strictEqual(props['hehe:electronVersion'], lock.packages['node_modules/electron'].version);
  assert.strictEqual(props['hehe:includeDevDependencies'], 'false');
});

t('AU1 当前 7 项已知告警在豁免清单未过期且版本匹配时通过', () => {
  const report = reportWith({
    '@mapbox/node-pre-gyp': vuln('high'),
    canvas: vuln('high'),
    glob: vuln('moderate'),
    'pdfjs-dist': vuln('high'),
    rimraf: vuln('moderate'),
    semver: vuln('moderate'),
    tar: vuln('critical'),
  });
  const r = evaluateAudit(report, waivers, { today: TODAY, lock });
  assert.strictEqual(r.ok, true, '应通过：' + JSON.stringify(r.errors));
  assert.strictEqual(r.waived.length, 7);
  assert.strictEqual(r.errors.length, 0);
});

t('AU2 新增未豁免的高危/严重告警必须失败', () => {
  const report = reportWith({
    'pdfjs-dist': vuln('high'),
    canvas: vuln('high'),
    '@mapbox/node-pre-gyp': vuln('high'),
    tar: vuln('critical'),
    'new-evil-pkg': vuln('high'),
  });
  const r = evaluateAudit(report, waivers, { today: TODAY, lock });
  assert.strictEqual(r.ok, false);
  assert.ok(r.errors.some((e) => e.includes('new-evil-pkg')), '错误里应点名新告警');
  assert.strictEqual(r.unwaived.length, 1);
});

t('AU3 豁免过期或版本不匹配时不放行', () => {
  const report = reportWith({ tar: vuln('critical') });
  const expired = evaluateAudit(report, waivers, { today: '2027-04-01', lock });
  assert.strictEqual(expired.ok, false);
  assert.ok(expired.errors.some((e) => e.includes('过期')));

  const badLock = { packages: { 'node_modules/tar': { version: '9.9.9' } } };
  const mismatch = evaluateAudit(report, waivers, { today: TODAY, lock: badLock });
  assert.strictEqual(mismatch.ok, false);
  assert.ok(mismatch.errors.some((e) => e.includes('未豁免')));
});

t('AU4 中危默认只提示，严格模式与畸形报告失败', () => {
  const report = reportWith({ 'some-moderate': vuln('moderate') });
  const normal = evaluateAudit(report, waivers, { today: TODAY, lock });
  assert.strictEqual(normal.ok, true);
  assert.strictEqual(normal.warnings.some((w) => w.package === 'some-moderate'), true);
  const strict = evaluateAudit(report, waivers, { today: TODAY, lock, strictModerate: true });
  assert.strictEqual(strict.ok, false);
  const malformed = evaluateAudit({ message: 'registry error' }, waivers, { today: TODAY, lock });
  assert.strictEqual(malformed.ok, false);
  assert.ok(malformed.errors[0].includes('不是有效的 npm audit'));
});

t('AU5 豁免文件结构校验会拦住缺少原因、错误日期与非法级别', () => {
  const bad = { waivers: [{ package: 'x', versions: [], maxSeverity: 'severe', expires: '2026/12/31', reason: '短', mitigation: '' }] };
  const v = validateWaivers(bad, TODAY);
  assert.ok(v.errors.length >= 5, '应报告多个结构问题：' + JSON.stringify(v.errors));
});

t('AU6 豁免必须记录复核日期，超过下次复查日期或日期倒置会失败', () => {
  const base = {
    package: 'tar', versions: ['6.2.1'], maxSeverity: 'critical',
    reviewed: '2026-12-23', reviewBy: '2027-03-31', expires: '2027-03-31',
    reason: '仅作为未安装的可选传递依赖出现在锁文件元数据中，运行时不使用。',
    mitigation: '打包排除该分支。',
  };
  assert.deepStrictEqual(validateWaivers({ waivers: [base] }, '2026-12-23').errors, []);
  const overdue = validateWaivers({ waivers: [base] }, '2027-04-01');
  assert.ok(overdue.errors.some((e) => e.includes('下次复查')), '超过复查日期应报错');
  const future = validateWaivers({ waivers: [Object.assign({}, base, { reviewed: '2027-01-01' })] }, '2026-12-23');
  assert.ok(future.errors.some((e) => e.includes('不能晚于今天')));
  const noReview = validateWaivers({ waivers: [Object.assign({}, base, { reviewed: '', reviewBy: '' })] }, '2026-12-23');
  assert.ok(noReview.errors.filter((e) => e.includes('review')).length >= 2);
  const afterExpiry = validateWaivers({ waivers: [Object.assign({}, base, { reviewBy: '2027-04-01' })] }, '2026-12-23');
  assert.ok(afterExpiry.errors.some((e) => e.includes('不能晚于 expires')));
});

done();