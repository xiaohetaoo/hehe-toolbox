'use strict';
/* 打 tag 与发布收尾的一键脚本。
 *
 * 为什么要有它（2026-12-29 v0.15.2 发版复盘）：
 *   1) 手动「等 CI 绿 → 打 tag → 推 tag → 等 Release」容易漏看 CI 状态：
 *      如果 CI 还在跑就推 tag，release.yml 查询不到 success，会在 Release 里
 *      再跑一遍 700 秒全量测试，平白发版多等十几分钟。
 *   2) 本机 DNS 曾临时解析不了 github.com，`git push origin vX.Y.Z` 直接失败；
 *      GitHub 同时支持 ssh.github.com:443，脚本自动回退，避免卡在最后一步。
 *   3) 推完 tag 后还要人肉轮询 Release 状态和草稿/Latest，容易漏。
 *
 * 流程：工作区干净 + 版本/文档预检 → 轮询同一 commit 的 CI 直到 success
 *      → 打 annotated tag 并推送（失败回退 ssh.github.com:443）→ 等 Release 完成并校验 url。
 *
 * 用法：
 *   node scripts/release-tag.js --dry-run       # 只检查版本/工作区/tag 状态，不做远端操作
 *   node scripts/release-tag.js                 # 完整执行（默认最多等 40 分钟）
 *   node scripts/release-tag.js --no-wait-release
 */
const path = require('path');
const { spawnSync } = require('child_process');
const { readText } = require('./lib/harness');

const ROOT = path.resolve(__dirname, '..');
const VERSION_RE = /^\d+\.\d+\.\d+$/;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function tagForVersion(version) {
  const v = String(version || '');
  if (!VERSION_RE.test(v)) throw new Error('版本号格式非法：' + v);
  return 'v' + v;
}

function parseRemoteUrl(url) {
  const s = String(url || '').trim();
  const patterns = [
    /^https?:\/\/github\.com\/([^/]+)\/([^/]+)$/,
    /^git@github\.com:([^/]+)\/([^/]+)$/,
    /^ssh:\/\/git@github\.com(?::\d+)?\/([^/]+)\/([^/]+)$/,
    /^ssh:\/\/git@ssh\.github\.com(?::\d+)?\/([^/]+)\/([^/]+)$/,
  ];
  for (const re of patterns) {
    const m = re.exec(s);
    if (!m) continue;
    const owner = m[1];
    const repo = m[2].replace(/\/$/, '').replace(/\.git$/, '');
    if (!owner || !repo) continue;
    return {
      host: 'github.com',
      owner,
      repo,
      httpsUrl: 'https://github.com/' + owner + '/' + repo + '.git',
      fallbackSshUrl: 'ssh://git@ssh.github.com:443/' + owner + '/' + repo + '.git',
    };
  }
  return null;
}

function filterDirtyLines(porcelain) {
  return String(porcelain || '').split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter(Boolean)
    .filter((l) => !/^\?\? promo(\/|$)/.test(l));
}

function checkVersionSync(pkg, lock) {
  const v = pkg && pkg.version;
  const top = lock && lock.version;
  const nested = lock && lock.packages && lock.packages[''] && lock.packages[''].version;
  if (!VERSION_RE.test(String(v || '')) || top !== v || nested !== v) {
    return { ok: false, message: 'package.json=' + v + '，lock=' + top + '，lock.packages[""]=' + nested };
  }
  return { ok: true, version: v };
}

function sortRunsAsc(runs) {
  return runs.slice().sort((a, b) => {
    const ca = String(a.createdAt || '');
    const cb = String(b.createdAt || '');
    if (ca !== cb) return ca < cb ? -1 : 1;
    return Number(a.databaseId || 0) - Number(b.databaseId || 0);
  });
}

function classifyCiRuns(runs, sha) {
  const list = (Array.isArray(runs) ? runs : []).filter((r) => r && r.headSha === sha);
  if (!list.length) return { state: 'missing', run: null };
  const run = sortRunsAsc(list).pop();
  if (run.status !== 'completed') return { state: 'waiting', run };
  if (run.conclusion === 'success') return { state: 'success', run };
  return { state: 'failed', run };
}

function pickReleaseRun(runs, sha) {
  const list = (Array.isArray(runs) ? runs : []).filter((r) => r && r.headSha === sha && r.event === 'push');
  if (!list.length) return null;
  return sortRunsAsc(list).pop();
}

/* 同一运行每次轮询都返回新快照（status/conclusion 会变），不能只在 databaseId 变化时才覆盖。 */
function nextReleaseRun(prev, latest) {
  return latest || prev;
}

/* 确认 HEAD 已经推送到上游分支，避免忘了 push 时白等 CI 40 分钟。 */
function isHeadPushed(head, upstreamSha) {
  return !!head && String(upstreamSha || '').trim() === String(head).trim();
}

function parseArgs(argv) {
  const args = argv || [];
  const readNum = (flag, def) => {
    const i = args.indexOf(flag);
    if (i < 0 || i + 1 >= args.length) return def;
    const n = Number(args[i + 1]);
    return Number.isFinite(n) && n > 0 ? n : def;
  };
  return {
    dryRun: args.includes('--dry-run'),
    noWaitRelease: args.includes('--no-wait-release'),
    waitMin: readNum('--wait-min', 40),
    pollSec: readNum('--poll-sec', 15),
  };
}

function runCmd(cmd, args, timeoutMs) {
  return spawnSync(cmd, args, {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: timeoutMs || 60000,
    maxBuffer: 8 * 1024 * 1024,
  });
}

function git(args, timeoutMs) {
  return runCmd('git', args, timeoutMs);
}

function gh(args, timeoutMs) {
  return runCmd('gh', args, timeoutMs || 30000);
}

function ghJson(args) {
  const r = gh(args);
  if (r.error || r.status !== 0) return { ok: false, error: (r.error && r.error.message) || r.stderr || r.stdout || 'gh 调用失败' };
  try {
    return { ok: true, data: JSON.parse(r.stdout || 'null') };
  } catch (e) {
    return { ok: false, error: 'gh 返回非 JSON：' + String(r.stdout || '').slice(0, 120) };
  }
}

async function waitForCI(sha, opts) {
  const deadline = Date.now() + opts.waitMin * 60000;
  let lastState = '';
  let lastWarn = 0;
  while (Date.now() < deadline) {
    const r = ghJson(['run', 'list', '--workflow', 'ci.yml', '--commit', sha, '--limit', '5',
      '--json', 'databaseId,status,conclusion,url,headSha,createdAt']);
    if (!r.ok) {
      if (Date.now() - lastWarn > 60000) {
        lastWarn = Date.now();
        console.log('等待 CI 时 gh 调用失败，将重试：' + String(r.error).split(/\r?\n/)[0].slice(0, 120));
      }
      await sleep(opts.pollSec * 1000);
      continue;
    }
    const c = classifyCiRuns(r.data, sha);
    if (c.state !== lastState) {
      lastState = c.state;
      if (c.state === 'success') console.log('✓ 同一 commit 的 CI 已通过：' + c.run.url);
      else if (c.state === 'failed') console.log('✗ 同一 commit 的 CI 失败：' + c.run.url);
      else if (c.state === 'waiting') console.log('… 等待 CI 完成：' + c.run.url);
      else console.log('… 等待 CI 运行出现在 GitHub Actions（commit ' + sha.slice(0, 7) + '）');
    }
    if (c.state === 'success') return c.run;
    if (c.state === 'failed') throw new Error('同一 commit 的 CI 未通过，未打 tag：' + c.run.url);
    await sleep(opts.pollSec * 1000);
  }
  throw new Error('等待 CI 超时（' + opts.waitMin + ' 分钟）；未打 tag，可稍后重试本脚本');
}

async function pushTag(tag, opts) {
  const remoteRes = git(['remote', 'get-url', 'origin']);
  const remote = remoteRes.status === 0 ? remoteRes.stdout.trim() : '';
  const first = git(['push', 'origin', 'refs/tags/' + tag], 120000);
  if (first.status === 0) return { via: 'origin', url: remote };
  const parsed = parseRemoteUrl(remote);
  if (!parsed) throw new Error('推送 tag 失败，且无法识别 origin 为 GitHub 仓库：' + String(first.stderr || '').trim());
  console.log('推送到 origin 失败，改用 GitHub 备用 443 SSH 通道重试：' + parsed.fallbackSshUrl);
  let last = first;
  for (let i = 0; i < 3; i++) {
    if (i) await sleep(5000);
    last = git(['push', parsed.fallbackSshUrl, 'refs/tags/' + tag], 120000);
    if (last.status === 0) return { via: 'ssh.github.com:443', url: parsed.fallbackSshUrl };
    console.log('备用通道第 ' + (i + 1) + ' 次推送失败：' + String(last.stderr || last.stdout || '').trim().split(/\r?\n/)[0]);
  }
  throw new Error('推送 tag 失败（已尝试备选 443 SSH）：' + String(last.stderr || last.stdout || '').trim().split(/\r?\n/)[0]);
}

async function waitForRelease(tag, sha, opts) {
  const deadline = Date.now() + opts.waitMin * 60000;
  let run = null;
  let lastWarn = 0;
  let lastWaitLog = 0;
  while (Date.now() < deadline) {
    const r = ghJson(['run', 'list', '--workflow', 'release.yml', '--limit', '10',
      '--json', 'databaseId,status,conclusion,url,headSha,event,createdAt']);
    if (!r.ok) {
      if (Date.now() - lastWarn > 60000) {
        lastWarn = Date.now();
        console.log('等待 Release 时 gh 调用失败，将重试：' + String(r.error).split(/\r?\n/)[0].slice(0, 120));
      }
      await sleep(opts.pollSec * 1000);
      continue;
    }
    const latest = pickReleaseRun(r.data, sha);
    if (latest) {
      if (!run || latest.databaseId !== run.databaseId) console.log('… Release 工作流已触发：' + latest.url);
      /* 同一 databaseId 的运行每次轮询都要用最新快照覆盖，否则 status 永远停在首次看到的 in_progress。 */
      run = nextReleaseRun(run, latest);
    }
    if (run && run.status === 'completed') {
      if (run.conclusion !== 'success') throw new Error('Release 工作流失败：' + run.url);
      return run;
    }
    if (!run && (Date.now() - lastWaitLog > 60000)) {
      lastWaitLog = Date.now();
      console.log('… 等待 tag ' + tag + ' 的 Release 工作流启动');
    }
    await sleep(opts.pollSec * 1000);
  }
  throw new Error('等待 Release 超时（' + opts.waitMin + ' 分钟），请到 Actions 查看');
}

function verifyRelease(tag, run) {
  const r = ghJson(['release', 'view', tag, '--json', 'url,isDraft,isPrerelease,tagName,name']);
  if (!r.ok) throw new Error('Release 工作流成功但读取 Release 失败：' + String(r.error).split(/\r?\n/)[0]);
  const rel = r.data || {};
  if (rel.tagName && rel.tagName !== tag) throw new Error('Release 标签不匹配：期望 ' + tag + '，实际 ' + rel.tagName);
  if (rel.isDraft) throw new Error('Release 仍是草稿：' + (rel.url || tag));
  if (rel.isPrerelease) throw new Error('Release 被标记为预发布：' + (rel.url || tag));
  console.log('✓ Release 已发布（非草稿、非预发布，工作流：' + run.url + '）');
  console.log('  ' + rel.name + '：' + rel.url);
  return rel;
}

async function main(argv) {
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log('用法：node scripts/release-tag.js [--dry-run] [--no-wait-release] [--wait-min N] [--poll-sec N]');
    return 0;
  }
  const opts = parseArgs(argv);
  const pkg = JSON.parse(readText('package.json'));
  const lock = JSON.parse(readText('package-lock.json'));
  const vs = checkVersionSync(pkg, lock);
  if (!vs.ok) throw new Error('版本号不同步：' + vs.message);
  const tag = tagForVersion(vs.version);

  const st = git(['status', '--porcelain']);
  if (st.status !== 0) throw new Error('git status 失败：' + String(st.stderr || '').trim());
  const dirty = filterDirtyLines(st.stdout);
  if (dirty.length) throw new Error('工作区有未提交改动（先提交再发版）：\n  ' + dirty.slice(0, 10).join('\n  '));

  const headRes = git(['rev-parse', 'HEAD']);
  if (headRes.status !== 0) throw new Error('读取 HEAD 失败');
  const head = headRes.stdout.trim();

  const localTag = git(['rev-parse', '-q', '--verify', 'refs/tags/' + tag + '^{commit}']);
  const tagExists = localTag.status === 0;
  if (tagExists && localTag.stdout.trim() !== head) {
    throw new Error(tag + ' 已存在且指向 ' + localTag.stdout.trim().slice(0, 7) + '，不是 HEAD；请升版本号');
  }

  if (opts.dryRun) {
    console.log('=== 发版打 tag 演练（--dry-run） ===');
    console.log('版本：' + vs.version + '  tag：' + tag + (tagExists ? '（本地已存在并指向 HEAD）' : '（待创建）'));
    console.log('HEAD：' + head);
    console.log('工作区：干净（允许未跟踪的 promo/）');
    console.log('将检查：docs-only 预检 → 等待同一 commit 的 CI success → 打 annotated tag → 推送 → 等 Release 工作流');
    return 0;
  }

  const pre = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'release-preflight.js'), '--docs-only'], {
    cwd: ROOT, encoding: 'utf8', timeout: 120000,
  });
  if (pre.status !== 0) {
    console.log((pre.stdout || '') + (pre.stderr || ''));
    throw new Error('docs-only 发版预检未通过，先修文档再发版');
  }
  console.log('✓ docs-only 发版预检通过');

  const upName = git(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']);
  if (upName.status !== 0) throw new Error('当前分支没有上游分支，无法确认提交已推送；先 git push -u origin <branch> 再运行');
  const up = git(['rev-parse', '@{u}']);
  if (up.status !== 0 || !isHeadPushed(head, up.stdout)) {
    throw new Error('当前 HEAD（' + head.slice(0, 7) + '）尚未推送到上游 ' + upName.stdout.trim()
      + '；先 git push origin <branch> 等 CI 跑起来，再运行 release:tag');
  }

  const ciRun = await waitForCI(head, opts);

  if (!tagExists) {
    const ct = git(['tag', '-a', tag, '-m', '核核工具箱 ' + tag]);
    if (ct.status !== 0) throw new Error('创建 tag ' + tag + ' 失败：' + String(ct.stderr || '').trim());
    console.log('✓ 已创建 annotated tag ' + tag + '（' + head.slice(0, 7) + '）');
  } else {
    console.log('本地已有 ' + tag + ' 指向 HEAD，跳过创建，直接确认远端');
  }
  const pushed = await pushTag(tag, opts);
  console.log('✓ 已推送 tag ' + tag + '（' + pushed.via + '），CI run：' + ciRun.url);
  if (opts.noWaitRelease) {
    console.log('已指定 --no-wait-release，不等待 Release 工作流完成。');
    return 0;
  }
  const relRun = await waitForRelease(tag, head, opts);
  verifyRelease(tag, relRun);
  return 0;
}

if (require.main === module) {
  main(process.argv.slice(2)).then((code) => process.exit(code)).catch((e) => {
    console.error('发版失败：' + (e && e.message ? e.message : e));
    process.exit(1);
  });
}

module.exports = {
  tagForVersion,
  parseRemoteUrl,
  filterDirtyLines,
  checkVersionSync,
  classifyCiRuns,
  pickReleaseRun,
  nextReleaseRun,
  isHeadPushed,
  parseArgs,
};