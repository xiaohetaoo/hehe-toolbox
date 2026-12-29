"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.exists = exists;
exports.lstatExists = lstatExists;
function errCode(err) {
    return (err && typeof err === 'object' && 'code' in err) ? String(err.code) : '';
}
async function exists(fsp, p) {
    try {
        await fsp.access(p);
        return true;
    }
    catch (err) {
        const code = errCode(err);
        if (code === 'ENOENT' || code === 'ENOTDIR')
            return false;
        throw err;
    }
}
async function lstatExists(fsp, p) {
    try {
        await fsp.lstat(p);
        return true;
    }
    catch (err) {
        const code = errCode(err);
        if (code === 'ENOENT' || code === 'ENOTDIR')
            return false;
        throw err;
    }
}
