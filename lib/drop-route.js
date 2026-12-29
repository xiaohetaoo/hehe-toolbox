'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["DropRoute"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.BY_TOOL = exports.MAP = void 0;
  exports.extOf = extOf;
  exports.route = route;
  exports.canHandle = canHandle;
  exports.extsOf = extsOf;
  exports.allExts = allExts;
  const MAP = {
      png: ['img-compress', 'img-watermark', 'img-stitch', 'img-scramble', 'screenshot-ocr', 'img2pdf', 'img-batch', 'img-dedup'],
      jpg: ['img-compress', 'img-watermark', 'img-stitch', 'img-scramble', 'screenshot-ocr', 'exif-view', 'img2pdf', 'img-batch', 'img-dedup'],
      jpeg: ['img-compress', 'img-watermark', 'img-stitch', 'img-scramble', 'screenshot-ocr', 'exif-view', 'img2pdf', 'img-batch', 'img-dedup'],
      jfif: ['img-compress', 'img-watermark', 'screenshot-ocr', 'exif-view', 'img2pdf', 'img-batch', 'img-dedup'],
      jpe: ['img-compress', 'img-watermark', 'screenshot-ocr', 'exif-view', 'img2pdf', 'img-batch', 'img-dedup'],
      webp: ['img-compress', 'img-watermark', 'img-batch', 'img-dedup'],
      bmp: ['img-compress', 'img-watermark', 'img-batch', 'img-dedup'],
      gif: ['img-compress', 'img-stitch', 'img-batch'],
      mp4: ['target-size', 'av-convert', 'av-info', 'video-press', 'video-trim', 'video-frames', 'audio-cut'],
      mkv: ['av-convert', 'av-info', 'video-press', 'video-trim', 'video-frames'],
      avi: ['av-convert', 'av-info', 'video-press', 'video-trim', 'video-frames'],
      mov: ['av-convert', 'av-info', 'video-press', 'video-trim', 'video-frames'],
      wmv: ['av-convert', 'av-info', 'video-press'],
      flv: ['av-convert', 'av-info'],
      webm: ['av-convert', 'av-info', 'video-press'],
      m4v: ['av-convert', 'av-info', 'video-press'],
      mpg: ['av-convert', 'av-info', 'video-press', 'video-trim', 'video-frames'],
      mpeg: ['av-convert', 'av-info', 'video-press', 'video-trim', 'video-frames'],
      m2ts: ['av-convert', 'av-info', 'video-press'],
      mts: ['av-convert', 'av-info', 'video-press'],
      '3gp': ['av-convert', 'av-info'],
      ogv: ['av-convert', 'av-info'],
      asf: ['av-convert', 'av-info'],
      f4v: ['av-convert', 'av-info'],
      vob: ['av-convert', 'av-info'],
      divx: ['av-convert', 'av-info'],
      mxf: ['av-convert', 'av-info'],
      ts: ['av-convert', 'av-info'],
      mp3: ['audio-cut', 'av-convert', 'av-info'],
      wav: ['audio-cut', 'av-convert', 'av-info'],
      flac: ['audio-cut', 'av-convert', 'av-info'],
      aac: ['audio-cut', 'av-convert', 'av-info'],
      m4a: ['audio-cut', 'av-convert', 'av-info'],
      ogg: ['audio-cut', 'av-convert', 'av-info'],
      wma: ['av-convert', 'av-info'],
      opus: ['audio-cut', 'av-convert', 'av-info'],
      ape: ['audio-cut', 'av-convert', 'av-info'],
      aif: ['audio-cut', 'av-convert', 'av-info'],
      aiff: ['audio-cut', 'av-convert', 'av-info'],
      amr: ['av-convert', 'av-info'],
      mka: ['av-convert', 'av-info'],
      ac3: ['av-convert', 'av-info'],
      dts: ['av-convert', 'av-info'],
      mp2: ['audio-cut', 'av-convert', 'av-info'],
      m4b: ['av-convert', 'av-info'],
      m4r: ['audio-cut', 'av-convert', 'av-info'],
      caf: ['av-convert', 'av-info'],
      wv: ['av-convert', 'av-info'],
      tta: ['av-convert', 'av-info'],
      pdf: ['pdf-tools', 'pdf2img', 'pdf-office-convert'],
      doc: ['doc-preview', 'pdf-office-convert'],
      docx: ['doc-preview', 'pdf-office-convert'],
      xls: ['doc-preview', 'pdf-office-convert'],
      xlsx: ['doc-preview', 'pdf-office-convert'],
      ppt: ['doc-preview', 'pdf-office-convert'],
      pptx: ['doc-preview', 'pdf-office-convert'],
      odt: ['doc-preview', 'pdf-office-convert'],
      ott: ['doc-preview', 'pdf-office-convert'],
      rtf: ['doc-preview', 'pdf-office-convert'],
      ods: ['doc-preview', 'pdf-office-convert'],
      xlsb: ['doc-preview', 'pdf-office-convert'],
      xlsm: ['doc-preview', 'pdf-office-convert'],
      odp: ['doc-preview', 'pdf-office-convert'],
      ppsx: ['doc-preview', 'pdf-office-convert'],
      pptm: ['doc-preview', 'pdf-office-convert'],
      md: ['markdown-preview', 'local-notes', 'diff-tool'],
      zip: ['zip-tool', 'archive-7z'],
      '7z': ['archive-7z', 'zip-tool'],
      rar: ['archive-7z'],
      tar: ['archive-7z'],
      gz: ['archive-7z'],
      bz2: ['archive-7z'],
      xz: ['archive-7z'],
      tgz: ['archive-7z'],
      tbz: ['archive-7z'],
      tbz2: ['archive-7z'],
      txz: ['archive-7z'],
      zst: ['archive-7z'],
      lzma: ['archive-7z'],
      lzh: ['archive-7z'],
      arj: ['archive-7z'],
      cab: ['archive-7z'],
      rpm: ['archive-7z'],
      deb: ['archive-7z'],
      cpio: ['archive-7z'],
      wim: ['archive-7z'],
      txt: ['text-stats', 'text-batch', 'case-convert', 'diff-tool', 'regex-test'],
      log: ['text-stats', 'regex-test', 'diff-tool'],
      ini: ['text-stats', 'diff-tool'],
      cfg: ['text-stats', 'diff-tool'],
      conf: ['text-stats', 'diff-tool'],
      json: ['json-format', 'csv-json', 'diff3'],
      jsonc: ['json-format', 'diff-tool'],
      json5: ['json-format', 'diff-tool'],
      csv: ['csv-json', 'text-stats'],
      tsv: ['text-stats', 'csv-json'],
      xml: ['json-format', 'text-stats'],
      yaml: ['json-format', 'diff-tool'],
      yml: ['json-format', 'diff-tool'],
      html: ['text-stats', 'unicode-convert', 'html-entity'],
      htm: ['text-stats', 'unicode-convert', 'html-entity'],
      css: ['text-stats', 'regex-test', 'diff-tool'],
      scss: ['text-stats', 'regex-test', 'diff-tool'],
      sass: ['text-stats', 'diff-tool'],
      less: ['text-stats', 'diff-tool'],
      js: ['text-stats', 'regex-test', 'diff-tool'],
      mjs: ['text-stats', 'regex-test', 'diff-tool'],
      cjs: ['text-stats', 'regex-test', 'diff-tool'],
      jsx: ['text-stats', 'regex-test', 'diff-tool'],
      tsx: ['text-stats', 'regex-test', 'diff-tool'],
      py: ['text-stats', 'regex-test', 'diff-tool'],
      java: ['text-stats', 'regex-test', 'diff-tool'],
      c: ['text-stats', 'regex-test', 'diff-tool'],
      h: ['text-stats', 'regex-test', 'diff-tool'],
      cpp: ['text-stats', 'regex-test', 'diff-tool'],
      hpp: ['text-stats', 'regex-test', 'diff-tool'],
      go: ['text-stats', 'regex-test', 'diff-tool'],
      rs: ['text-stats', 'regex-test', 'diff-tool'],
      rb: ['text-stats', 'regex-test', 'diff-tool'],
      php: ['text-stats', 'regex-test', 'diff-tool'],
      sql: ['text-stats', 'regex-test', 'diff-tool'],
      sh: ['text-stats', 'regex-test', 'diff-tool'],
      bat: ['text-stats', 'diff-tool'],
      cmd: ['text-stats', 'diff-tool'],
      ps1: ['text-stats', 'diff-tool'],
      srt: ['text-stats', 'text-batch'],
      ass: ['text-stats', 'text-batch'],
      ssa: ['text-stats', 'text-batch'],
      vtt: ['text-stats', 'text-batch'],
      lrc: ['text-stats', 'text-batch'],
      m3u: ['text-stats', 'text-batch'],
      m3u8: ['text-stats', 'text-batch'],
      pls: ['text-stats', 'text-batch'],
      cue: ['text-stats', 'text-batch'],
      ris: ['text-stats', 'diff-tool'],
      gcode: ['text-stats', 'diff-tool'],
      exe: ['hash-tool', 'file-unlock', 'file-crypt'],
      dll: ['hash-tool', 'file-unlock'],
      msi: ['hash-tool', 'file-unlock'],
      msix: ['hash-tool'],
      appx: ['hash-tool'],
      iso: ['hash-tool', 'file-unlock'],
      img: ['hash-tool'],
      bin: ['hash-tool', 'file-crypt'],
  };
  exports.MAP = MAP;
  const BY_TOOL = {};
  exports.BY_TOOL = BY_TOOL;
  for (const ext of Object.keys(MAP)) {
      for (const id of MAP[ext]) {
          const set = BY_TOOL[id] || (BY_TOOL[id] = new Set());
          set.add(ext);
      }
  }
  function extOf(p) {
      const s = String(p == null ? '' : p);
      const base = s.replace(/\\/g, '/').split('/').pop() || '';
      const i = base.lastIndexOf('.');
      if (i <= 0 || i === base.length - 1)
          return '';
      return base.slice(i + 1).toLowerCase();
  }
  function firstCandidateCounts(exts) {
      const firstCount = new Map();
      for (const e of exts) {
          const first = MAP[e] && MAP[e][0];
          if (first)
              firstCount.set(first, (firstCount.get(first) || 0) + 1);
      }
      return firstCount;
  }
  function collectRouteState(list, isDir) {
      const byExt = {};
      const unknown = [];
      const covered = new Map();
      const exts = [];
      for (const p of list) {
          if (isDir(p))
              continue;
          const e = extOf(p);
          if (!e)
              continue;
          if (exts.indexOf(e) === -1)
              exts.push(e);
          const cands = MAP[e];
          if (!cands) {
              if (unknown.indexOf(e) === -1)
                  unknown.push(e);
              continue;
          }
          byExt[e] = cands.slice();
          for (const id of cands)
              covered.set(id, (covered.get(id) || 0) + 1);
      }
      return { byExt, unknown, covered, exts };
  }
  function compareCandidates(a, b, covered, firstCount) {
      const d = (covered.get(b) || 0) - (covered.get(a) || 0);
      if (d)
          return d;
      const f = (firstCount.get(b) || 0) - (firstCount.get(a) || 0);
      if (f)
          return f;
      return String(a).localeCompare(String(b));
  }
  function route(paths, opts) {
      const isDir = (opts && opts.isDir) || (() => false);
      const list = Array.isArray(paths) ? paths.map(String) : [];
      const { byExt, unknown, covered, exts } = collectRouteState(list, isDir);
      const firstCount = firstCandidateCounts(exts);
      const candidates = [...covered.keys()].sort((a, b) => compareCandidates(a, b, covered, firstCount));
      return {
          exts,
          byExt,
          candidates,
          ambiguous: candidates.length > 1,
          unknown,
      };
  }
  function canHandle(toolId, p) {
      const set = BY_TOOL[String(toolId)];
      if (!set)
          return false;
      const e = extOf(p);
      return !!e && set.has(e);
  }
  function extsOf(toolId) {
      const set = BY_TOOL[String(toolId)];
      return set ? [...set].sort() : [];
  }
  function allExts() { return Object.keys(MAP).sort(); }

  return exports;
});
