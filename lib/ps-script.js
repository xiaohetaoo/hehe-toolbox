"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.BOM = void 0;
exports.withBom = withBom;
/* Windows PowerShell 脚本编码约定（TypeScript 源）。 */
const BOM = '\uFEFF';
exports.BOM = BOM;
function withBom(text) {
    const s = String(text == null ? '' : text);
    return s.startsWith(BOM) ? s : BOM + s;
}
