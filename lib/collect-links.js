"use strict";
function createCollectLinks({ fsp, path }) {
    return async function collectLinks(root, opts) {
        const o = opts || {};
        const maxEntries = o.maxEntries || 200000;
        const wantSize = !!o.wantSize;
        const found = [];
        let scanned = 0;
        let truncated = false;
        let bytes = 0;
        let files = 0;
        let dirs = 0;
        const stack = [path.resolve(root)];
        while (stack.length) {
            const cur = stack.pop();
            if (cur === undefined)
                break;
            let ents;
            try {
                ents = await fsp.readdir(cur, { withFileTypes: true });
            }
            catch (err) {
                continue;
            }
            dirs++;
            for (const d of ents) {
                scanned++;
                if (scanned > maxEntries) {
                    truncated = true;
                    break;
                }
                const full = path.join(cur, d.name);
                if (d.isSymbolicLink()) {
                    found.push(full);
                    continue;
                }
                if (d.isDirectory()) {
                    stack.push(full);
                    continue;
                }
                if (wantSize && d.isFile()) {
                    try {
                        const st = await fsp.stat(full);
                        bytes += st.size;
                        files++;
                    }
                    catch (err) { /* 忽略单个文件失败 */ }
                }
            }
            if (truncated)
                break;
        }
        return { links: found, scanned, truncated, bytes, files, dirs };
    };
}
module.exports = createCollectLinks;
