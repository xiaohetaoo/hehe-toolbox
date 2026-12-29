'use strict';
/* 官方安装包直下模块（lib/app-installer.js）的行为测试：
 * 不联网，用可注入的 requestFn/spawnFn 模拟重定向、断流、哈希错误和取消。 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { Readable } = require('stream');
const { t, done } = require('./lib/harness');
const Installer = require('../lib/app-installer.js');
const AppCatalog = require('../lib/app-catalog.js');

function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }

function response(body, headers, status) {
  const chunks = Array.isArray(body) ? body : [Buffer.isBuffer(body) ? body : Buffer.from(String(body))];
  return Object.assign(Readable.from(chunks), {
    statusCode: status == null ? 200 : status,
    headers: headers || {},
  });
}

function fakeRequest(handler) {
  const calls = [];
  function requestFn(url, onResponse, onError) {
    calls.push(String(url));
    let cancelled = 0;
    let timer = null;
    const act = handler(String(url), calls.length - 1);
    const run = () => {
      if (cancelled) return;
      if (act.error) onError(act.error);
      else onResponse(act.res);
    };
    timer = setTimeout(run, act.delay == null ? 0 : act.delay);
    return { cancel() { cancelled++; if (timer) clearTimeout(timer); if (act.res && act.res.destroy) { try { act.res.destroy(); } catch (e) {} } } };
  }
  requestFn.calls = calls;
  return requestFn;
}

function makeTempRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-installer-test-'));
}
function countInstallerDirs(root) {
  try { return fs.readdirSync(root).filter((n) => n.startsWith('hehe-installer-')).length; } catch (e) { return 0; }
}
function specFor(data, extra) {
  return Object.assign({
    version: '1.2.3',
    url: 'https://github.com/example/app/releases/download/v1.2.3/App_setup.exe',
    sha256: sha256(data),
    size: data.length,
    fileName: 'App_setup.exe',
    interactive: true,
  }, extra || {});
}

t('AI1 官方直下规格校验拦截不安全地址、哈希和文件名', () => {
  const data = Buffer.from('hello installer');
  const good = specFor(data);
  const checked = Installer.validateDirectSpec(good);
  assert.strictEqual(checked.sha256, good.sha256);
  const bads = [
    Object.assign({}, good, { url: 'http://github.com/a.exe' }),
    Object.assign({}, good, { url: 'https://example.com/a.exe' }),
    Object.assign({}, good, { url: 'https://github.com:8443/a.exe' }),
    Object.assign({}, good, { sha256: '1234' }),
    Object.assign({}, good, { fileName: 'App_setup.zip' }),
    Object.assign({}, good, { fileName: '../App_setup.exe' }),
    Object.assign({}, good, { size: 0 }),
    Object.assign({}, good, { size: 5 * 1024 * 1024 * 1024 }),
    Object.assign({}, good, { version: '' }),
  ];
  for (const bad of bads) assert.throws(() => Installer.validateDirectSpec(bad), /不|只允许|缺少/);
  for (const id of ['uvr', 'freefilesync']) {
    assert.doesNotThrow(() => Installer.validateDirectSpec(AppCatalog.directOf(id)), id + ' 的登记信息必须合法');
  }
});

t('AI2 重定向只允许 HTTPS 与白名单官方域名', () => {
  assert.strictEqual(Installer.isAllowedDownloadHost('github.com'), true);
  assert.strictEqual(Installer.isAllowedDownloadHost('release-assets.githubusercontent.com'), true);
  assert.strictEqual(Installer.isAllowedDownloadHost('evil.example.com'), false);
  assert.strictEqual(Installer.isAllowedDownloadHost('github.com.evil.com'), false);
  assert.strictEqual(
    Installer.resolveRedirectUrl('https://github.com/a/b.exe', 'https://release-assets.githubusercontent.com/x.exe'),
    'https://release-assets.githubusercontent.com/x.exe'
  );
  assert.throws(() => Installer.resolveRedirectUrl('https://github.com/a.exe', 'http://github.com/a.exe'), /HTTPS/);
  assert.throws(() => Installer.resolveRedirectUrl('https://github.com/a.exe', 'https://evil.example.com/a.exe'), /非官方域名/);
  assert.throws(() => Installer.resolveRedirectUrl('https://github.com/a.exe', 'https://github.com:8443/a.exe'), /端口/);
  assert.throws(() => Installer.resolveRedirectUrl('https://github.com/a.exe', ''), /无效|空/);
});

t('AI3 下载成功：先写临时文件、校验哈希，校验通过才启动安装器', async () => {
  const root = makeTempRoot();
  const data = Buffer.from('MZ' + 'x'.repeat(200));
  const spec = specFor(data);
  const events = [];
  const spawned = [];
  let seenPath = '';
  let seenHash = '';
  const requestFn = fakeRequest(() => ({ res: response([data.subarray(0, 100), data.subarray(100)], { 'content-length': String(data.length) }) }));
  try {
    const r = await Installer.installFromOfficial('demo-app', spec, {
      tempRoot: root,
      requestFn,
      emit: (ev) => events.push(ev),
      spawnFn: async (file, args, opts) => {
        seenPath = file;
        seenHash = sha256(await fs.promises.readFile(file));
        spawned.push({ file, args, opts });
      },
    });
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.strictEqual(r.installerLaunched, true);
    assert.strictEqual(r.interactive, true);
    assert.strictEqual(requestFn.calls.length, 1);
    assert.strictEqual(seenPath, path.join(path.dirname(seenPath), 'App_setup.exe'));
    assert.ok(/hehe-installer-demo-app-/.test(path.dirname(seenPath)), '安装包必须位于受控临时目录');
    assert.strictEqual(seenHash, sha256(data));
    assert.strictEqual(spawned.length, 1);
    assert.deepStrictEqual(spawned[0].args, []);
    assert.strictEqual(spawned[0].opts.detached, true);
    assert.strictEqual(spawned[0].opts.shell, false);
    const phases = events.map((e) => e.phase);
    for (const p of ['connecting', 'downloading', 'verifying', 'launching', 'installer-opened']) {
      assert.ok(phases.includes(p), '缺少阶段事件 ' + p + '，实际：' + phases.join(','));
    }
    const downloading = events.filter((e) => e.phase === 'downloading');
    assert.ok(downloading.length >= 1 && downloading[downloading.length - 1].percent === 100);
    assert.ok(fs.existsSync(seenPath), '启动安装器期间安装包必须仍然存在');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

t('AI4 大小不一致：Content-Length 或实际字节数不对都拒绝执行并清理临时目录', async () => {
  const root = makeTempRoot();
  const data = Buffer.from('MZ' + 'a'.repeat(50));
  const spec = specFor(data);
  let spawned = 0;
  try {
    const headerBad = await Installer.installFromOfficial('bad-size-h', spec, {
      tempRoot: root,
      requestFn: fakeRequest(() => ({ res: response(data, { 'content-length': String(data.length + 2) }) })),
      spawnFn: async () => { spawned++; },
    });
    assert.strictEqual(headerBad.ok, false);
    assert.ok(/大小/.test(headerBad.error), headerBad.error);

    const shortSpec = specFor(data, { size: data.length + 10, sha256: sha256(Buffer.alloc(data.length + 10)) });
    const shortBody = await Installer.installFromOfficial('bad-size-len', shortSpec, {
      tempRoot: root,
      requestFn: fakeRequest(() => ({ res: response(data, {}) })),
      spawnFn: async () => { spawned++; },
    });
    assert.strictEqual(shortBody.ok, false);
    assert.ok(/大小|不一致/.test(shortBody.error), shortBody.error);

    const longSpec = specFor(data, { size: 10, sha256: sha256(data.subarray(0, 10)) });
    const longBody = await Installer.installFromOfficial('bad-size-over', longSpec, {
      tempRoot: root,
      requestFn: fakeRequest(() => ({ res: response(data, {}) })),
      spawnFn: async () => { spawned++; },
    });
    assert.strictEqual(longBody.ok, false);
    assert.ok(/大小|超过|不一致/.test(longBody.error), longBody.error);
    assert.strictEqual(spawned, 0, '大小不符时绝不能启动安装器');
    assert.strictEqual(countInstallerDirs(root), 0, '失败后临时目录必须清理');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

t('AI5 哈希不一致：明确报校验失败、不启动安装器、不留临时文件', async () => {
  const root = makeTempRoot();
  const data = Buffer.from('MZ' + 'b'.repeat(80));
  const spec = specFor(data, { sha256: '0'.repeat(64) });
  let spawned = 0;
  try {
    const r = await Installer.installFromOfficial('bad-hash', spec, {
      tempRoot: root,
      requestFn: fakeRequest(() => ({ res: response(data, { 'content-length': String(data.length) }) })),
      spawnFn: async () => { spawned++; },
    });
    assert.strictEqual(r.ok, false);
    assert.ok(/校验失败/.test(r.error), r.error);
    assert.strictEqual(spawned, 0, '哈希不符时绝不能运行文件');
    assert.strictEqual(countInstallerDirs(root), 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

t('AI6 重定向到非官方域名会拒绝；合法重定向可继续下载', async () => {
  const root = makeTempRoot();
  const data = Buffer.from('MZ' + 'c'.repeat(40));
  const spec = specFor(data);
  try {
    const calls = [];
    const evil = await Installer.installFromOfficial('redir-evil', spec, {
      tempRoot: root,
      spawnFn: async () => { throw new Error('must not spawn'); },
      requestFn: (url, onResponse) => {
        calls.push(String(url));
        setTimeout(() => onResponse(response('', { location: 'https://evil.example.com/App_setup.exe' }, 302)), 0);
        return { cancel() {} };
      },
    });
    assert.strictEqual(evil.ok, false);
    assert.ok(/非官方域名/.test(evil.error), evil.error);
    assert.strictEqual(calls.length, 1, '被拒绝的重定向目标不应再发请求');
    assert.strictEqual(countInstallerDirs(root), 0, '被拒绝的重定向不应留下临时目录');

    let count = 0;
    const good = await Installer.installFromOfficial('redir-ok', spec, {
      tempRoot: root,
      spawnFn: async () => {},
      requestFn: fakeRequest((url) => {
        count++;
        if (count === 1) return { res: response('', { location: 'https://release-assets.githubusercontent.com/final.exe' }, 302) };
        assert.strictEqual(url, 'https://release-assets.githubusercontent.com/final.exe');
        return { res: response(data, { 'content-length': String(data.length) }) };
      }),
    });
    assert.strictEqual(good.ok, true, JSON.stringify(good));

    const loops = await Installer.installFromOfficial('redir-loop', spec, {
      tempRoot: root,
      spawnFn: async () => {},
      requestFn: fakeRequest(() => ({ res: response('', { location: 'https://github.com/again.exe' }, 302) })),
    });
    assert.strictEqual(loops.ok, false);
    assert.ok(/重定向/.test(loops.error), loops.error);
    assert.strictEqual(countInstallerDirs(root), 1, '只剩成功启动安装器的那一份临时包');
    assert.ok(fs.readdirSync(root).some((n) => n.startsWith('hehe-installer-redir-ok-')), '成功安装的临时包应保留给安装向导使用');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

t('AI7 用户取消下载：返回 cancelled、清理临时目录，并可再次下载', async () => {
  const root = makeTempRoot();
  const data = Buffer.from('MZ' + 'd'.repeat(300));
  const spec = specFor(data);
  let spawnCount = 0;
  let cancelCalls = 0;
  try {
    const r = await Installer.installFromOfficial('cancel-me', spec, {
      tempRoot: root,
      spawnFn: async () => { spawnCount++; },
      emit: (ev) => {
        if (ev.phase === 'downloading' && ev.percent > 0) Installer.cancelOfficial('cancel-me');
      },
      requestFn: (url, onResponse) => {
        const res = response([data.subarray(0, 100), data.subarray(100)], { 'content-length': String(data.length) });
        const origDestroy = res.destroy.bind(res);
        res.destroy = (err) => { cancelCalls++; return origDestroy(err); };
        setTimeout(() => onResponse(res), 0);
        return { cancel() { cancelCalls++; try { origDestroy(new Error('cancel')); } catch (e) {} } };
      },
    });
    assert.strictEqual(r.ok, false, JSON.stringify(r));
    assert.strictEqual(r.cancelled, true, '应标记为取消：' + JSON.stringify(r));
    assert.strictEqual(spawnCount, 0, '取消后不能启动安装器');
    assert.ok(cancelCalls >= 1, '取消应通知当前请求/响应');
    assert.strictEqual(countInstallerDirs(root), 0, '取消后必须清理临时目录');
    assert.strictEqual(Installer.cancelOfficial('cancel-me'), false, '结束后不应残留可取消状态');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

t('AI8 服务器错误与网络错误给出人话提示，且不残留目录', async () => {
  const root = makeTempRoot();
  const data = Buffer.from('MZ' + 'e'.repeat(20));
  const spec = specFor(data);
  try {
    const r404 = await Installer.installFromOfficial('http-404', spec, {
      tempRoot: root,
      spawnFn: async () => {},
      requestFn: fakeRequest(() => ({ res: response('', {}, 404) })),
    });
    assert.strictEqual(r404.ok, false);
    assert.ok(/HTTP 404/.test(r404.error), r404.error);

    const netErr = Object.assign(new Error('getaddrinfo ENOTFOUND github.com'), { code: 'ENOTFOUND' });
    const rNet = await Installer.installFromOfficial('net-err', spec, {
      tempRoot: root,
      spawnFn: async () => {},
      requestFn: fakeRequest(() => ({ error: netErr })),
    });
    assert.strictEqual(rNet.ok, false);
    assert.ok(/无法连接下载服务器/.test(rNet.error), rNet.error);
    assert.strictEqual(countInstallerDirs(root), 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

t('AI9 只清理超过 24 小时的本应用临时目录，不动其他文件', () => {
  const root = makeTempRoot();
  try {
    const oldDir = path.join(root, 'hehe-installer-old-abc');
    const freshDir = path.join(root, 'hehe-installer-new-def');
    const otherDir = path.join(root, 'other-tool-dir');
    fs.mkdirSync(oldDir); fs.mkdirSync(freshDir); fs.mkdirSync(otherDir);
    const now = Date.now();
    const oldTime = new Date(now - 25 * 60 * 60 * 1000);
    fs.utimesSync(oldDir, oldTime, oldTime);
    const removed = Installer.cleanupOldInstallers(root, now);
    assert.strictEqual(removed, 1);
    assert.strictEqual(fs.existsSync(oldDir), false);
    assert.strictEqual(fs.existsSync(freshDir), true);
    assert.strictEqual(fs.existsSync(otherDir), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

t('AI10 同一软件下载中再次安装会被挡住，结束后可重试', async () => {
  const root = makeTempRoot();
  const data = Buffer.from('MZ' + 'f'.repeat(40));
  const spec = specFor(data);
  try {
    let release = null;
    const first = Installer.installFromOfficial('busy-app', spec, {
      tempRoot: root,
      spawnFn: async () => {},
      requestFn: (url, onResponse, onError) => {
        release = () => onError(new Error('test stop'));
        return { cancel() { if (release) release(); } };
      },
    });
    await new Promise((r) => setTimeout(r, 15));
    const second = await Installer.installFromOfficial('busy-app', spec, { tempRoot: root, spawnFn: async () => {} });
    assert.strictEqual(second.ok, false);
    assert.ok(/正在下载或安装/.test(second.error), second.error);
    Installer.cancelOfficial('busy-app');
    const firstResult = await first;
    assert.strictEqual(firstResult.cancelled, true);
    assert.strictEqual(countInstallerDirs(root), 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

done();