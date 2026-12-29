'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["ClipAnalyze"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.ACTIONS = void 0;
  exports.detectHash = detectHash;
  exports.detectPath = detectPath;
  exports.detectUrl = detectUrl;
  exports.detectJson = detectJson;
  exports.detectBase64Image = detectBase64Image;
  exports.detectJwt = detectJwt;
  exports.detectColor = detectColor;
  exports.detectTimestamp = detectTimestamp;
  exports.detectMojibake = detectMojibake;
  exports.analyze = analyze;
  function tr(key, vars, fallback) {
      try {
          const host = (typeof window !== 'undefined' ? window : globalThis);
          const i = host && host.i18n;
          if (i && typeof i.t === 'function') {
              const v = i.t(key, vars);
              if (v && v !== key)
                  return v;
          }
      }
      catch (e) { }
      return fallback;
  }
  function b64Decode(s, enc) {
      const str = String(s == null ? '' : s);
      const g = (typeof globalThis !== 'undefined' ? globalThis : {});
      if (typeof g.atob === 'function') {
          const bin = g.atob(str);
          if (!enc)
              return bin;
          try {
              const bytes = new Uint8Array(bin.length);
              for (let i = 0; i < bin.length; i++)
                  bytes[i] = bin.charCodeAt(i);
              if (g.TextDecoder)
                  return new g.TextDecoder(enc).decode(bytes);
              return bin;
          }
          catch (e) {
              return bin;
          }
      }
      if (typeof Buffer !== 'undefined')
          return Buffer.from(str, 'base64').toString((enc || 'binary'));
      return '';
  }
  function isHex(s) { return /^[0-9a-fA-F]+$/.test(s); }
  function isSingleLine(s, maxLen) {
      if (s.length > (maxLen || 4096))
          return false;
      return s.indexOf('\n') < 0 && s.indexOf('\r') < 0;
  }
  const HASH_LEN = { 32: 'MD5', 40: 'SHA-1', 56: 'SHA-224', 64: 'SHA-256', 96: 'SHA-384', 128: 'SHA-512' };
  function detectHash(s) {
      const t = s.trim();
      if (!HASH_LEN[t.length])
          return null;
      if (!isHex(t))
          return null;
      return { algo: HASH_LEN[t.length], value: t.toLowerCase() };
  }
  function detectPath(s) {
      const t = s.trim();
      if (!isSingleLine(t, 512))
          return null;
      if (/^[A-Za-z]:[\\/][^\0]*$/.test(t))
          return t;
      if (/^\\\\[^\\]+\\[^\\]+/.test(t))
          return t;
      if (/^\/[^\0]*\/[^\0]+$/.test(t))
          return t;
      return null;
  }
  function detectUrl(s) {
      const t = s.trim();
      if (!isSingleLine(t, 2048))
          return null;
      if (/^(https?|ftp):\/\/[^\s]+$/i.test(t))
          return t;
      return null;
  }
  function detectJson(s) {
      const t = s.trim();
      if (!t)
          return null;
      const c = t[0];
      if (c !== '{' && c !== '[')
          return null;
      if (t.length > 2 * 1024 * 1024)
          return null;
      try {
          const v = JSON.parse(t);
          return { kind: Array.isArray(v) ? 'array' : 'object', len: Array.isArray(v) ? v.length : Object.keys(v).length };
      }
      catch (e) {
          return null;
      }
  }
  function sniffImageMime(bin) {
      const b0 = bin.charCodeAt(0), b1 = bin.charCodeAt(1), b2 = bin.charCodeAt(2), b3 = bin.charCodeAt(3);
      if (b0 === 0x89 && b1 === 0x50 && b2 === 0x4e && b3 === 0x47)
          return 'png';
      if (b0 === 0xff && b1 === 0xd8 && b2 === 0xff)
          return 'jpeg';
      if (bin.slice(0, 4) === 'GIF8')
          return 'gif';
      if (b0 === 0x42 && b1 === 0x4d)
          return 'bmp';
      if (bin.slice(0, 4) === 'RIFF' && bin.slice(8, 12) === 'WEBP')
          return 'webp';
      return null;
  }
  function detectBase64Image(s) {
      const t = s.trim();
      if (/^data:image\/(png|jpeg|jpg|webp|gif|bmp);base64,/i.test(t)) {
          const m = /^data:image\/([a-z]+)/i.exec(t);
          return { form: 'dataurl', mime: (m && m[1]) || 'png' };
      }
      if (t.length < 20 || t.length > 40 * 1024 * 1024)
          return null;
      if (!/^[A-Za-z0-9+/=\r\n]+$/.test(t))
          return null;
      try {
          const mime = sniffImageMime(b64Decode(t.replace(/\s/g, '')));
          return mime ? { form: 'raw', mime } : null;
      }
      catch (e) {
          return null;
      }
  }
  function detectJwt(s) {
      const t = s.trim();
      if (!isSingleLine(t, 8192))
          return null;
      const m = /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]*)$/.exec(t);
      if (!m)
          return null;
      try {
          const pad = m[1] + '='.repeat((4 - m[1].length % 4) % 4);
          const json = JSON.parse(b64Decode(pad.replace(/-/g, '+').replace(/_/g, '/'), 'utf8'));
          if (!json || typeof json !== 'object' || !json.alg)
              return null;
          return { header: json };
      }
      catch (e) {
          return null;
      }
  }
  function detectColor(s) {
      const t = s.trim();
      if (/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(t))
          return { form: 'hex', value: t };
      const m = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(t);
      if (!m)
          return null;
      const r = +m[1], g = +m[2], b = +m[3];
      const a = m[4] === undefined ? 1 : +m[4];
      if (r > 255 || g > 255 || b > 255)
          return null;
      if (!(a >= 0 && a <= 1))
          return null;
      return { form: 'rgb', r, g, b, a };
  }
  function detectTimestamp(s) {
      const t = s.trim();
      if (!/^\d{10}$/.test(t) && !/^\d{13}$/.test(t))
          return null;
      const n = Number(t);
      const ms = t.length === 10 ? n * 1000 : n;
      const MIN = 946684800000;
      const MAX = 4102444800000;
      if (ms < MIN || ms > MAX)
          return null;
      return { unit: t.length === 10 ? 's' : 'ms', ms };
  }
  function detectMojibake(s) {
      if (!s)
          return null;
      const t = s.slice(0, 4000);
      let bad = 0;
      for (let i = 0; i < t.length; i++) {
          const c = t.charCodeAt(i);
          if (c === 0xFFFD)
              bad++;
          else if (c >= 0x80 && c <= 0xFF)
              bad++;
      }
      const ratio = bad / Math.max(1, t.length);
      return ratio > 0.25 ? { ratio: Math.round(ratio * 100) } : null;
  }
  const ACTIONS = {
      imgPin: { id: 'imgPin', label: '贴图置顶', icon: 'pin', tool: null, needImage: true },
      imgOcr: { id: 'imgOcr', label: '识别文字', icon: 'type', tool: 'screenshot-ocr', needImage: true },
      imgSave: { id: 'imgSave', label: '保存为文件', icon: 'save', tool: null, needImage: true },
      imgCompress: { id: 'imgCompress', label: '图片压缩', icon: 'image', tool: 'img-compress', needImage: true },
      urlOpen: { id: 'urlOpen', label: '在浏览器打开', icon: 'external', tool: null },
      urlPing: { id: 'urlPing', label: 'Ping 测试', icon: 'activity', tool: 'ping-test' },
      urlDownload: { id: 'urlDownload', label: '下载文件', icon: 'download', tool: 'downloader' },
      pathReveal: { id: 'pathReveal', label: '在资源管理器打开', icon: 'folder', tool: null },
      pathHash: { id: 'pathHash', label: '计算哈希', icon: 'hash', tool: 'hash-tool' },
      pathUnlock: { id: 'pathUnlock', label: '占用解锁', icon: 'unlock', tool: 'file-unlock' },
      pathProps: { id: 'pathProps', label: '查看属性', icon: 'info', tool: null },
      pathUnix: { id: 'pathUnix', label: '复制为 Unix 路径', icon: 'code', tool: null },
      pathName: { id: 'pathName', label: '复制文件名', icon: 'file', tool: null },
      pathDir: { id: 'pathDir', label: '复制所在目录', icon: 'folder', tool: null },
      txtJson: { id: 'txtJson', label: 'JSON 格式化', icon: 'code', tool: 'json-format' },
      txtBase64: { id: 'txtBase64', label: 'Base64 解码', icon: 'code', tool: 'base64' },
      txtMojibake: { id: 'txtMojibake', label: '乱码修复', icon: 'wand', tool: 'mojibake-fix' },
      txtStats: { id: 'txtStats', label: '文本统计', icon: 'list', tool: 'text-stats' },
      txtRegex: { id: 'txtRegex', label: '正则测试', icon: 'regex', tool: 'regex-test' },
      txtDiff: { id: 'txtDiff', label: '文档对比', icon: 'branch', tool: 'diff-tool' },
      txtDiff3: { id: 'txtDiff3', label: '三栏对比', icon: 'table', tool: 'diff3' },
      txtTranslate: { id: 'txtTranslate', label: '翻译', icon: 'languages', tool: 'translate' },
      hashNone: { id: 'hashNone', label: '哈希校验', icon: 'hash', tool: 'hash-tool' },
      tsConvert: { id: 'tsConvert', label: '时间戳转换', icon: 'clock', tool: 'timestamp' },
      colorConvert: { id: 'colorConvert', label: '颜色转换', icon: 'droplet', tool: 'color-convert' },
      jwtDecode: { id: 'jwtDecode', label: 'Base64 解码（看载荷）', icon: 'key', tool: 'base64' },
  };
  exports.ACTIONS = ACTIONS;
  function analyzeEarly(input) {
      const inp = input || {};
      if (inp.isImage) {
          const sz = inp.imageSize ? tr('clipAct.size', { w: inp.imageSize.w, h: inp.imageSize.h }, '（' + inp.imageSize.w + ' × ' + inp.imageSize.h + '）') : '';
          return {
              kind: 'image', label: tr('clipAct.kind.image', { size: sz }, '图片' + sz), detail: tr('clipAct.detail.image', null, '剪贴板里的图片'),
              actions: ['imgOcr', 'imgCompress', 'imgPin', 'imgSave'],
          };
      }
      const text = String(inp.text == null ? '' : inp.text);
      if (!text.trim()) {
          return { kind: 'empty', label: tr('clipAct.kind.empty', null, '空'), detail: tr('clipAct.detail.empty', null, '剪贴板里没有可识别的内容'), actions: [] };
      }
      return { text };
  }
  function analyzeTail(text) {
      const color = detectColor(text);
      if (color) {
          return { kind: 'color', label: tr('clipAct.kind.color', null, '颜色值'), detail: text.trim(), actions: ['colorConvert'], raw: color };
      }
      const ts = detectTimestamp(text);
      if (ts) {
          let when = '';
          try {
              when = new Date(ts.ms).toLocaleString();
          }
          catch (e) { }
          return { kind: 'timestamp', label: tr('clipAct.kind.timestamp', { unit: ts.unit }, '时间戳（' + ts.unit + '）'), detail: when, actions: ['tsConvert'], raw: ts };
      }
      const bad = detectMojibake(text);
      if (bad) {
          return {
              kind: 'mojibake', label: tr('clipAct.kind.mojibake', { ratio: bad.ratio }, '疑似乱码（' + bad.ratio + '% 异常字符）'), detail: text.slice(0, 100),
              actions: ['txtMojibake', 'txtStats'], raw: bad,
          };
      }
      const lines = text.split(/\r?\n/).length;
      return {
          kind: 'text',
          label: tr('clipAct.kind.text', { n: text.length, lines }, '文本（' + text.length + ' 字符 · ' + lines + ' 行）'),
          detail: text.slice(0, 120).replace(/\s+/g, ' '),
          actions: ['txtStats', 'txtRegex', 'txtDiff', 'txtDiff3', 'txtTranslate'],
          raw: { len: text.length, lines },
      };
  }
  function analyze(input) {
      const early = analyzeEarly(input);
      if ('kind' in early)
          return early;
      const text = early.text;
      const path = detectPath(text);
      if (path) {
          return {
              kind: 'path', label: tr('clipAct.kind.path', null, '文件路径'), detail: path.slice(0, 120),
              actions: ['pathReveal', 'pathHash', 'pathUnlock', 'pathProps',
                  'pathUnix', 'pathName', 'pathDir'],
              raw: { path },
          };
      }
      const url = detectUrl(text);
      if (url) {
          return {
              kind: 'url', label: tr('clipAct.kind.url', null, '网址'), detail: url.slice(0, 120),
              actions: ['urlOpen', 'urlPing', 'urlDownload'],
              raw: { url },
          };
      }
      const json = detectJson(text);
      if (json) {
          return {
              kind: 'json',
              label: json.kind === 'array' ? tr('clipAct.kind.jsonArray', { n: json.len }, 'JSON 数组（' + json.len + ' 项）') : tr('clipAct.kind.jsonObject', { n: json.len }, 'JSON 对象（' + json.len + ' 个键）'),
              detail: text.trim().slice(0, 100).replace(/\s+/g, ' '),
              actions: ['txtJson', 'txtDiff', 'txtStats'],
              raw: json,
          };
      }
      const b64 = detectBase64Image(text);
      if (b64) {
          return {
              kind: 'base64image', label: tr('clipAct.kind.base64Image', { mime: b64.mime }, 'Base64 图片（' + b64.mime + '）'), detail: text.trim().slice(0, 80) + '…',
              actions: ['imgSave', 'imgOcr', 'imgCompress'],
              raw: b64,
          };
      }
      const hash = detectHash(text);
      if (hash) {
          return {
              kind: 'hash', label: tr('clipAct.kind.hash', { algo: hash.algo }, hash.algo + ' 哈希'), detail: hash.value,
              actions: ['hashNone'],
              raw: hash,
          };
      }
      const jwt = detectJwt(text);
      if (jwt) {
          return {
              kind: 'jwt', label: tr('clipAct.kind.jwt', null, 'JWT 令牌'), detail: tr('clipAct.detail.jwtAlgo', { algo: jwt.header.alg || '?' }, '算法 ' + (jwt.header.alg || '?')),
              actions: ['jwtDecode'],
              raw: jwt,
          };
      }
      return analyzeTail(text);
  }

  return exports;
});
