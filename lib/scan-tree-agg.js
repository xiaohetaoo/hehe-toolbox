"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.sepPrefixOf = sepPrefixOf;
exports.addFileSizeToAncestors = addFileSizeToAncestors;
/* 目录树扫描祖先体积聚合（TypeScript 源）。 */
const path = require("path");
function sepPrefixOf(root) { return root.endsWith(path.sep) ? root : root + path.sep; }
function addFileSizeToAncestors(dirSize, scanRoot, filePath, size) {
    const sepPrefix = sepPrefixOf(scanRoot);
    let cur = path.dirname(filePath);
    while (cur === scanRoot || cur.startsWith(sepPrefix) || cur === path.parse(cur).root) {
        if (dirSize.has(cur)) {
            const prev = dirSize.get(cur);
            if (prev !== undefined)
                dirSize.set(cur, prev + size);
        }
        if (cur === path.parse(cur).root || cur === scanRoot)
            break;
        const parent = path.dirname(cur);
        if (parent === cur)
            break;
        cur = parent;
    }
}
