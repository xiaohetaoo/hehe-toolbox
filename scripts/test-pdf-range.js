'use strict';
/* PDF 分片读取（lib/pdf-range.js）回归：区间夹取、base64 解码、RangeTransport 行为。 */
const assert = require('assert');
const { t, done } = require('./lib/harness');
const PR = require('../lib/pdf-range');

t('PDFR-01 clampRange 夹取越界/非法/超长区间', () => {
  assert.deepStrictEqual(PR.clampRange(10, 20, 100), { start: 10, len: 10 });
  assert.deepStrictEqual(PR.clampRange(-5, 5, 100), { start: 0, len: 5 });
  assert.deepStrictEqual(PR.clampRange(90, 999, 100), { start: 90, len: 10 });
  assert.deepStrictEqual(PR.clampRange(200, 300, 100), { start: 100, len: 0 });
  assert.deepStrictEqual(PR.clampRange(0, 99999999, 99999999), { start: 0, len: PR.MAX_CHUNK });
});

t('PDFR-02 b64ToBytes 空值与正常解码', () => {
  assert.strictEqual(PR.b64ToBytes('').length, 0);
  assert.strictEqual(PR.b64ToBytes('!!!').length, 0);
  assert.deepStrictEqual(Array.from(PR.b64ToBytes(Buffer.from([0, 1, 255]).toString('base64'))), [0, 1, 255]);
});

t('PDFR-03 createTransport 按区间读并回传字节', async () => {
  const calls = [];
  function FakeTransport(length, initialData, progressiveDone) {
    this.length = length; this.initialData = initialData; this.progressiveDone = progressiveDone;
    this.events = [];
    this.aborted = false;
  }
  FakeTransport.prototype.onDataRange = function (begin, chunk) { this.events.push({ begin, len: chunk.length }); };
  FakeTransport.prototype.abort = function () { this.aborted = true; };
  const tr = PR.createTransport({ PDFDataRangeTransport: FakeTransport }, {
    size: 1000,
    initialData: new Uint8Array([1, 2]),
    readRange: async (begin, len) => {
      calls.push({ begin, len });
      return new Uint8Array(len).fill(begin % 255);
    },
  });
  assert.ok(tr, '应创建 transport');
  assert.strictEqual(tr.length, 1000);
  assert.strictEqual(tr.initialData.length, 2);
  tr.requestDataRange(300, 400);
  tr.requestDataRange(990, 5000);
  await new Promise((r) => setTimeout(r, 10));
  assert.deepStrictEqual(calls, [{ begin: 300, len: 100 }, { begin: 990, len: 10 }]);
  assert.deepStrictEqual(tr.events, [{ begin: 300, len: 100 }, { begin: 990, len: 10 }]);
});

t('PDFR-04 abort 后迟到结果不再回传，读取失败回传空块', async () => {
  function FakeTransport(length, initialData) { this.length = length; this.initialData = initialData; this.events = []; }
  FakeTransport.prototype.onDataRange = function (begin, chunk) { this.events.push({ begin, len: chunk.length }); };
  let resolveRead;
  const tr = PR.createTransport({ PDFDataRangeTransport: FakeTransport }, {
    size: 500, initialData: null,
    readRange: () => new Promise((r) => { resolveRead = r; }),
  });
  tr.requestDataRange(0, 100);
  await new Promise((r) => setTimeout(r, 5));
  tr.abort();
  resolveRead(new Uint8Array(100));
  await new Promise((r) => setTimeout(r, 10));
  assert.strictEqual(tr.events.length, 0, 'abort 后不应再 onDataRange');
  let rejectRead;
  const tr2 = PR.createTransport({ PDFDataRangeTransport: FakeTransport }, {
    size: 500, initialData: null,
    readRange: () => new Promise((_, rej) => { rejectRead = rej; }),
  });
  tr2.requestDataRange(0, 100);
  await new Promise((r) => setTimeout(r, 5));
  rejectRead(new Error('io'));
  await new Promise((r) => setTimeout(r, 10));
  assert.deepStrictEqual(tr2.events, [{ begin: 0, len: 0 }], '读取失败应回传空块避免永久挂起');
});

t('PDFR-05 不支持的 pdfjsLib 返回 null', () => {
  assert.strictEqual(PR.createTransport(null, { size: 1, readRange: async () => new Uint8Array(0) }), null);
  assert.strictEqual(PR.createTransport({}, { size: 1, readRange: async () => new Uint8Array(0) }), null);
});

done();