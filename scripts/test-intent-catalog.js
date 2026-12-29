'use strict';
/* 需求词推荐目录（lib/intent-catalog.js）与软件目录的契约、匹配与安全边界。 */
const assert = require('assert');
const { t, done } = require('./lib/harness');
const IC = require('../lib/intent-catalog.js');
const AppCatalog = require('../lib/app-catalog.js');
const AppGroups = require('../lib/app-groups.js');
const Installer = require('../lib/app-installer.js');

const CJK = /[\u4e00-\u9fff]/;

t('IC1 意图目录结构完整，英文文案不含中文', () => {
  const intents = IC.all();
  const guides = IC.allGuides();
  assert.ok(intents.length >= 12, '意图条目过少：' + intents.length);
  assert.ok(guides.length >= 3, '指南条目过少：' + guides.length);
  const ids = new Set();
  for (const it of intents) {
    assert.ok(it.id && !ids.has(it.id), '意图 id 重复或为空：' + it.id);
    ids.add(it.id);
    assert.ok(it.titleZh && it.titleEn && !CJK.test(it.titleEn), it.id + ' 标题缺失或英文含中文');
    assert.ok(Array.isArray(it.aliases) && it.aliases.length >= 2, it.id + ' 别名过少');
    assert.ok(Array.isArray(it.entries) && it.entries.length >= 1 && it.entries.length <= 3, it.id + ' 推荐条目数量不合法');
    if (it.warningEn) assert.ok(!CJK.test(it.warningEn), it.id + ' 英文警告含中文');
    for (const e of it.entries) {
      assert.ok(!!e.appId !== !!e.guideId, it.id + ' 的条目必须且只能指向 appId 或 guideId');
      assert.ok(e.reasonZh && e.reasonEn && !CJK.test(e.reasonEn), it.id + ' 条目理由缺失或英文含中文');
      if (e.appId) assert.ok(AppCatalog.get(e.appId), it.id + ' 引用了不存在的软件：' + e.appId);
      if (e.guideId) {
        const g = IC.guideOf(e.guideId);
        assert.ok(g, it.id + ' 引用了不存在的指南：' + e.guideId);
        assert.ok(/^https:\/\//.test(g.url), g.id + ' 官网链接必须是 HTTPS');
        assert.ok(g.nameZh && g.nameEn && !CJK.test(g.nameEn), g.id + ' 名称缺失或英文含中文');
        assert.ok(g.summaryEn && !CJK.test(g.summaryEn) && g.reqEn && !CJK.test(g.reqEn), g.id + ' 英文说明含中文');
      }
    }
  }
});

t('IC2 共享别名只能在同一意图家族内（语音生成的三选一）', () => {
  const owners = new Map();
  for (const it of IC.all()) {
    for (const raw of it.aliases) {
      const key = IC.normalizeText(raw);
      assert.ok(key.length >= 2, it.id + ' 的别名太短：' + raw);
      if (!owners.has(key)) owners.set(key, []);
      owners.get(key).push(it);
    }
  }
  for (const [alias, list] of owners) {
    if (list.length <= 1) continue;
    const family = list[0].family;
    assert.ok(family, '别名「' + alias + '」被多个意图共享但没有家族：' + list.map((x) => x.id).join(','));
    assert.ok(list.every((x) => x.family === family), '别名「' + alias + '」跨家族共享：' + list.map((x) => x.id).join(','));
  }
});

t('IC3 常见需求词能命中正确意图，模糊词给出限定数量的选项', () => {
  for (const q of ['人声分离', '提取伴奏', '伴奏提取', '去人声', 'UVR']) {
    const r = IC.search(q);
    assert.ok(r.length >= 1 && r[0].intent.id === 'vocal-remover', q + ' 应首选 vocal-remover，实际：' + r.map((x) => x.intent.id).join(','));
    assert.strictEqual(r[0].intent.entries[0].appId, 'uvr');
  }
  const vague = IC.search('语音生成');
  assert.strictEqual(vague.length, 3, '语音生成应给出三种选择，实际：' + vague.map((x) => x.intent.id).join(','));
  assert.deepStrictEqual(vague.map((x) => x.intent.id).sort(), ['ai-voice', 'tts', 'voice-clone']);
  assert.ok(vague.every((x) => x.intent.family === 'voice-gen'));
  assert.strictEqual(IC.hasSharedExactAlias(vague, '语音生成'), true);
  const clone = IC.search('声音克隆');
  assert.strictEqual(clone.length, 1, '声音克隆是明确意图，不应展开成三选一');
  assert.strictEqual(clone[0].intent.id, 'voice-clone');
  const stt = IC.search('录音转文字');
  assert.strictEqual(stt[0].intent.id, 'speech-to-text');
  assert.strictEqual(stt[0].intent.entries[0].appId, 'buzz');
  assert.strictEqual(IC.search('U盘启动盘')[0].intent.entries[0].appId, 'rufus');
  assert.strictEqual(IC.search('PDF 编辑')[0].intent.entries[0].appId, 'pdf24');
  assert.strictEqual(IC.search('图片变清晰')[0].intent.entries[0].appId, 'upscayl');
  assert.deepStrictEqual(IC.search('乱码修复'), []);
  assert.deepStrictEqual(IC.search('a'), []);
  assert.deepStrictEqual(IC.search(''), []);
  assert.ok(IC.search('语音', 3).length <= 3, '搜索结果必须受限');
});

t('IC4 需要部署的开源项目不伪装成一键安装', () => {
  for (const id of ['ai-voice', 'voice-clone']) {
    const it = IC.get(id);
    assert.ok(it && it.entries.every((e) => !e.appId && !!e.guideId), id + ' 只能指向指南，不能直接绑定安装包');
    for (const e of it.entries) assert.strictEqual(IC.guideOf(e.guideId).kind, 'source');
  }
  const tts = IC.get('tts');
  assert.strictEqual(tts.entries[0].appId, 'balabolka');
  assert.ok(!tts.entries.some((e) => e.guideId), '文字朗读可直接装 Balabolka，不应混入部署指南');
});

t('IC5 可安装软件都有路线，目录分组没有遗漏或幽灵项', () => {
  const diff = AppGroups.diff(AppCatalog.all());
  assert.deepStrictEqual(diff.missing, [], '软件库分组漏了：' + diff.missing.join(','));
  assert.deepStrictEqual(diff.unknown, [], '软件库分组多出不存在的：' + diff.unknown.join(','));
  assert.strictEqual(AppCatalog.installModeOf('uvr'), 'winget');
  assert.strictEqual(AppCatalog.installModeOf('freefilesync'), 'direct');
  assert.strictEqual(AppCatalog.installModeOf('photos'), null);
  assert.strictEqual(AppCatalog.canInstall('uvr'), true);
  assert.strictEqual(AppCatalog.canInstall('freefilesync'), true);
  assert.strictEqual(AppCatalog.canInstall('photos'), false);
  for (const id of ['uvr', 'balabolka', 'buzz', 'obs', 'rufus', 'pdf24', 'upscayl', 'calibre', 'virtualbox', 'freefilesync', 'recuva']) {
    const app = AppCatalog.get(id);
    assert.ok(app && AppCatalog.canInstall(id), id + ' 必须可以安装');
    assert.ok(AppCatalog.licenseOf(id, 'zh') && AppCatalog.licenseOf(id, 'en'), id + ' 缺许可说明');
    assert.ok(app.officialUrl && /^https:\/\//.test(app.officialUrl), id + ' 官网必须是 HTTPS');
  }
  for (const id of ['uvr', 'buzz', 'rufus', 'virtualbox', 'freefilesync', 'recuva']) {
    assert.ok(AppCatalog.riskOf(id, 'zh') && AppCatalog.riskOf(id, 'en'), id + ' 必须带风险提示');
  }
  const copy = AppCatalog.directOf('uvr');
  copy.sha256 = 'tampered';
  assert.notStrictEqual(AppCatalog.directOf('uvr').sha256, 'tampered', 'directOf 必须返回副本');
});

t('IC6 登记的官方直下项通过安装器安全校验', () => {
  for (const id of AppCatalog.all()) {
    const spec = AppCatalog.directOf(id);
    if (!spec) continue;
    const checked = Installer.validateDirectSpec(spec);
    assert.strictEqual(checked.url, spec.url, id + ' 直链校验后发生变化');
    assert.strictEqual(checked.size, spec.size, id + ' 大小不一致');
    assert.ok(Installer.isAllowedDownloadHost(new URL(spec.url).hostname), id + ' 下载域名不在白名单');
  }
  assert.ok(AppCatalog.directOf('uvr'), 'UVR 应有官方直下兜底');
  assert.ok(AppCatalog.directOf('freefilesync'), 'FreeFileSync 应有官方直下');
});

done();