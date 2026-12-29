"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.buildDirEntries = buildDirEntries;
function buildDirEntries(entries, fulls, stats) {
    return entries.map((d, i) => {
        const full = fulls[i];
        const st = stats.get(full);
        return { name: d.name, path: full, isDir: d.isDirectory(), isLink: d.isSymbolicLink(), size: st ? st.size : 0, mtime: st ? st.mtimeMs : 0 };
    });
}
