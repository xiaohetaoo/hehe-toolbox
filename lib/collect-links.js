'use strict';
/* 收集目录树中的符号链接/联接（不跟随链接），可同时累计文件体积。
 * 从 ipc/dir-acl-links.js 拆出，由调用方注入 fsp/path。 */
module.exports = function createCollectLinks({ fsp, path }) {
  return async function collectLinks(root, opts) {
    const o = opts || /** @type {typeof opts} */ ({});
    const maxEntries = o.maxEntries || 200000;
    const wantSize = !!o.wantSize;
    const found = [];
    let scanned = 0, truncated = false;
    let bytes = 0, files = 0, dirs = 0;
    const stack = [path.resolve(root)];
    while (stack.length) {
      const cur = stack.pop();
      let ents;
      try { ents = await fsp.readdir(cur, { withFileTypes: true }); }
      catch (err) { continue; }
      dirs++;
      for (const d of ents) {
        scanned++;
        if (scanned > maxEntries) { truncated = true; break; }
        const full = path.join(cur, d.name);
        if (d.isSymbolicLink()) { found.push(full); continue; }
        if (d.isDirectory()) { stack.push(full); continue; }
        if (wantSize && d.isFile()) {
          try { const st = await fsp.stat(full); bytes += st.size; files++; } catch (err) {}
        }
      }
      if (truncated) break;
    }
    return { links: found, scanned, truncated, bytes, files, dirs };
  };
};