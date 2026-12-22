'use strict';
/* ipc/system-basics.js 的真实模块行为测试：用最小电子侧桩加载 register，
 * 直接调用捕获到的各通道 handler，覆盖屏幕、剪贴板、农历、二维码与电池。 */
const assert = require('assert');
const CH = require('../lib/channels').CHANNELS;

let pass = 0, fail = 0;
const ta = async (name, fn) => {
  try { await fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

const handlers = {};
const state = {
  cursor: { x: 10, y: 20 },
  display: { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, size: { width: 1920, height: 1080 }, scaleFactor: 1.25 },
  primary: { id: 1 },
  sources: [],
  captureOpts: null,
  clipText: '',
  clipImage: { empty: true, url: 'data:image/png;base64,OLD' },
  writtenImage: null,
  imgEmptyFlag: false,
  psImpl: null,
  throwDay: null,
  s2lCalls: [],
  l2sCalls: [],
};

const screen = {
  getCursorScreenPoint: () => state.cursor,
  getDisplayNearestPoint: () => state.display,
  getPrimaryDisplay: () => state.primary,
};
const desktopCapturer = {
  getSources: async (opts) => { state.captureOpts = opts; return state.sources; },
};
const clipboard = {
  writeText: (t) => { state.clipText = t; },
  readText: () => state.clipText,
  writeImage: (img) => { state.writtenImage = img; },
  readImage: () => ({ isEmpty: () => state.clipImage.empty, toDataURL: () => state.clipImage.url }),
};
const nativeImage = {
  createFromDataURL: (u) => ({ isEmpty: () => state.imgEmptyFlag, toDataURL: () => 'data:png:' + String(u).length }),
};
const solarlunar = {
  solar2lunar: (y, m, d) => {
    state.s2lCalls.push([y, m, d]);
    if (state.throwDay === d) throw new Error('bad day');
    return { y, m, d, lunar: true };
  },
  lunar2solar: (y, m, d, leap) => {
    state.l2sCalls.push([y, m, d, leap]);
    return { y, m, d, leap, solar: true };
  },
};

require('../ipc/system-basics')({
  handle: (ch, fn) => { handlers[ch] = fn; },
  ps: async (...args) => state.psImpl(...args),
  screen,
  desktopCapturer,
  clipboard,
  nativeImage,
  solarlunar,
});

function call(ch, ...args) {
  assert.strictEqual(typeof handlers[ch], 'function', '缺少通道处理器：' + ch);
  return handlers[ch](null, ...args);
}

(async () => {
  await ta('SB1 SCREEN.CURSOR：返回坐标与最近显示器 bounds/scaleFactor', async () => {
    state.cursor = { x: 123, y: 456 };
    const r = await call(CH.SCREEN.CURSOR);
    assert.deepStrictEqual(r, {
      x: 123, y: 456,
      display: { bounds: state.display.bounds, scaleFactor: 1.25 },
    });
  });

  await ta('SB2 SCREEN.CAPTURE：按 display_id 命中当前屏并带缩放后的缩略图尺寸', async () => {
    state.display = { id: 7, bounds: { x: 0, y: 0, width: 1600, height: 900 }, size: { width: 1600, height: 900 }, scaleFactor: 1.5 };
    state.cursor = { x: 5, y: 6 };
    state.sources = [
      { display_id: '99', thumbnail: { toDataURL: () => 'data:other' } },
      { display_id: '7', thumbnail: { toDataURL: () => 'data:right' } },
    ];
    const r = await call(CH.SCREEN.CAPTURE);
    assert.strictEqual(r.dataUrl, 'data:right');
    assert.deepStrictEqual(r.display, { bounds: state.display.bounds, scaleFactor: 1.5, size: state.display.size });
    assert.deepStrictEqual(r.cursor, { x: 5, y: 6 });
    assert.deepStrictEqual(state.captureOpts, { types: ['screen'], thumbnailSize: { width: 2400, height: 1350 } });
  });

  await ta('SB3 SCREEN.CAPTURE：多屏且主屏不匹配时拒绝兜底；单屏或正对主屏才可兜底', async () => {
    state.display = { id: 1, bounds: { x: 0, y: 0, width: 100, height: 100 }, size: { width: 100, height: 100 }, scaleFactor: 1 };
    state.primary = { id: 2 };
    state.sources = [
      { display_id: '9', thumbnail: { toDataURL: () => 'data:first' } },
      { display_id: '8', thumbnail: { toDataURL: () => 'data:second' } },
    ];
    await assert.rejects(() => call(CH.SCREEN.CAPTURE), /无法定位当前显示器的画面/);

    state.sources = [{ display_id: '9', thumbnail: { toDataURL: () => 'data:only' } }];
    const only = await call(CH.SCREEN.CAPTURE);
    assert.strictEqual(only.dataUrl, 'data:only');

    state.display = { id: 2, bounds: { x: 0, y: 0, width: 100, height: 100 }, size: { width: 100, height: 100 }, scaleFactor: 1 };
    state.sources = [
      { display_id: '9', thumbnail: { toDataURL: () => 'data:primary-fallback' } },
      { display_id: '8', thumbnail: { toDataURL: () => 'data:other' } },
    ];
    const prim = await call(CH.SCREEN.CAPTURE);
    assert.strictEqual(prim.dataUrl, 'data:primary-fallback');
  });

  await ta('SB4 剪贴板文本：写文本与读文本走同一 clipboard', async () => {
    state.clipText = '';
    assert.strictEqual(await call(CH.CLIP.WRITE_TEXT, 'hello 核核'), true);
    assert.strictEqual(state.clipText, 'hello 核核');
    assert.strictEqual(await call(CH.CLIP.READ_TEXT), 'hello 核核');
  });

  await ta('SB5 剪贴板图片：空图拒绝写入不清空旧剪贴板；合法图正常写入', async () => {
    state.imgEmptyFlag = true;
    state.writtenImage = null;
    assert.throws(() => call(CH.CLIP.WRITE_IMAGE, 'data:image/png;base64,AA'), /图片数据无效/);
    assert.strictEqual(state.writtenImage, null, '空图不应调用 writeImage');
    assert.throws(() => call(CH.CLIP.WRITE_IMAGE, null), /图片数据无效/);

    state.imgEmptyFlag = false;
    assert.strictEqual(await call(CH.CLIP.WRITE_IMAGE, 'data:image/png;base64,OK'), true);
    assert.ok(state.writtenImage && state.writtenImage.isEmpty() === false, '合法图片应写入剪贴板');
  });

  await ta('SB6 剪贴板图片：非空返回 dataURL，空图返回 null', async () => {
    state.clipImage = { empty: false, url: 'data:image/png;base64,CLIP' };
    assert.strictEqual(await call(CH.CLIP.READ_IMAGE), 'data:image/png;base64,CLIP');
    state.clipImage = { empty: true, url: 'data:image/png;base64,EMPTY' };
    assert.strictEqual(await call(CH.CLIP.READ_IMAGE), null);
  });

  await ta('SB7 农历单日换算：solar2lunar 与 lunar2solar 参数正确转发（闰月转布尔）', async () => {
    state.s2lCalls = [];
    state.l2sCalls = [];
    const s = await call(CH.LUNAR.S2L, 2026, 12, 23);
    assert.deepStrictEqual(state.s2lCalls, [[2026, 12, 23]]);
    assert.strictEqual(s.lunar, true);
    const l1 = await call(CH.LUNAR.L2S, 2025, 6, 10, 1);
    const l2 = await call(CH.LUNAR.L2S, 2025, 6, 10, 0);
    assert.deepStrictEqual(state.l2sCalls, [[2025, 6, 10, true], [2025, 6, 10, false]]);
    assert.strictEqual(l1.leap, true);
    assert.strictEqual(l2.leap, false);
  });

  await ta('SB8 农历整月：参数校验、天数与逐日结果，某日抛错只把该日置 null', async () => {
    assert.throws(() => call(CH.LUNAR.MONTH, 2026, 13), /月份参数不合法/);
    assert.throws(() => call(CH.LUNAR.MONTH, 2026, 0), /月份参数不合法/);
    assert.throws(() => call(CH.LUNAR.MONTH, 'x', 5), /月份参数不合法/);
    assert.throws(() => call(CH.LUNAR.MONTH, 2026, 5.5), /月份参数不合法/);
    state.s2lCalls = [];
    state.throwDay = 15;
    const r = await call(CH.LUNAR.MONTH, '2026', '2');
    state.throwDay = null;
    assert.strictEqual(r.year, 2026);
    assert.strictEqual(r.month, 2);
    assert.strictEqual(r.days, 28);
    assert.strictEqual(r.items.length, 28);
    assert.strictEqual(r.items[14], null);
    assert.deepStrictEqual(r.items[0], { y: 2026, m: 2, d: 1, lunar: true });
    assert.strictEqual(state.s2lCalls.length, 28);
  });

  await ta('SB9 二维码：默认与自定义参数完整传给 qrcode.toBuffer，返回 base64', async () => {
    const qrPath = require.resolve('qrcode');
    const orig = require.cache[qrPath];
    const calls = [];
    require.cache[qrPath] = {
      id: qrPath, filename: qrPath, loaded: true,
      exports: { toBuffer: async (text, opts) => { calls.push([text, opts]); return Buffer.from('PNGDATA'); } },
    };
    try {
      const r1 = await call(CH.QR.GENERATE, 'hello');
      assert.strictEqual(r1.b64, Buffer.from('PNGDATA').toString('base64'));
      assert.strictEqual(calls[0][0], 'hello');
      assert.deepStrictEqual(calls[0][1], {
        type: 'png', width: 320, margin: 2, errorCorrectionLevel: 'M',
        color: { dark: '#1D2129', light: '#FFFFFF' },
      });
      await call(CH.QR.GENERATE, 'custom', { size: 128, margin: 0, level: 'H', dark: '#000', light: '#fff' });
      assert.deepStrictEqual(calls[1][1], {
        type: 'png', width: 128, margin: 0, errorCorrectionLevel: 'H',
        color: { dark: '#000', light: '#fff' },
      });
    } finally {
      if (orig) require.cache[qrPath] = orig;
      else delete require.cache[qrPath];
    }
  });

  await ta('SB10 电池健康度：数组/对象两种 JSON、缺失字段、ps 抛错与非法 JSON 均安全归一', async () => {
    state.psImpl = async (cmd) => {
      if (/BatteryStaticData/.test(cmd)) return { stdout: JSON.stringify([{ DesignedCapacity: 50000 }]) };
      return { stdout: JSON.stringify([{ FullChargedCapacity: 42500 }]) };
    };
    const r = await call(CH.SYS.BATTERY_DETAIL);
    assert.deepStrictEqual(r, { designCap: 50000, fullCap: 42500, health: 85 });

    state.psImpl = async (cmd) => {
      if (/BatteryStaticData/.test(cmd)) return { stdout: JSON.stringify({ DesignedCapacity: 60000 }) };
      return { stdout: JSON.stringify({ FullChargedCapacity: 90000 }) };
    };
    const capped = await call(CH.SYS.BATTERY_DETAIL);
    assert.strictEqual(capped.health, 100, '健康度应封顶 100');

    state.psImpl = async () => ({ stdout: '' });
    assert.strictEqual(await call(CH.SYS.BATTERY_DETAIL), null);

    state.psImpl = async () => ({ stdout: JSON.stringify([{ DesignedCapacity: 0 }]) });
    assert.strictEqual(await call(CH.SYS.BATTERY_DETAIL), null);

    state.psImpl = async () => { throw new Error('wmic failed'); };
    assert.strictEqual(await call(CH.SYS.BATTERY_DETAIL), null);

    state.psImpl = async () => ({ stdout: 'not-json' });
    assert.strictEqual(await call(CH.SYS.BATTERY_DETAIL), null);
  });

  console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.log('FAIL  套件异常：' + (e && e.message));
  process.exit(1);
});