"use strict";
/* zip 压缩条目重名编号：目录冲突加目录名后缀，文件冲突改文件名加(1)(2)。 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.makeUniqueZipEntryName = makeUniqueZipEntryName;
const path = require('path');
function makeUniqueZipEntryName() {
    const used = new Set();
    const uniqEntryDir = (base) => {
        if (!used.has(base.toLowerCase())) {
            used.add(base.toLowerCase());
            return base;
        }
        for (let i = 1; i < 10000; i++) {
            const cand = `${base}(${i})`;
            if (!used.has(cand.toLowerCase())) {
                used.add(cand.toLowerCase());
                return cand;
            }
        }
        return base + '(' + Date.now() + ')';
    };
    const uniqueFileName = (base) => {
        let entryName = base;
        const stem = path.basename(base, path.extname(base));
        const ext = path.extname(base);
        for (let i = 1; used.has(entryName.toLowerCase()); i++)
            entryName = `${stem}(${i})${ext}`;
        used.add(entryName.toLowerCase());
        return entryName;
    };
    return { uniqEntryDir, uniqueFileName };
}
