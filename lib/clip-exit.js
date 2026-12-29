"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.clearHistoryOnExit = clearHistoryOnExit;
/* 退出时清空剪贴板历史（TypeScript 源）。 */
const path = require("path");
const ClipThumbs = require("./clip-thumbs");
function isClipImgPath(clipImgDir, p) {
    const dir = typeof clipImgDir === 'string' && clipImgDir ? path.resolve(clipImgDir).toLowerCase() : '';
    if (!dir)
        return false;
    try {
        const abs = path.resolve(String(p)).toLowerCase();
        return abs.startsWith(dir + path.sep) && /\.(?:png|jpe?g|webp|gif)$/i.test(abs);
    }
    catch (e) {
        return false;
    }
}
function removeClipImages(hist, clipImgDir, nodeFs) {
    for (const it of hist) {
        if (!it || it.type !== 'image' || !it.file)
            continue;
        if (!isClipImgPath(clipImgDir, it.file))
            continue;
        try {
            nodeFs.unlinkSync(it.file);
        }
        catch (e) { /* 已被用户删掉或占用 */ }
        try {
            nodeFs.unlinkSync(ClipThumbs.thumbPathFor(clipImgDir || '', it.file));
        }
        catch (e) { /* 没有缩略图/已删 */ }
    }
}
function clearHistoryOnExit(deps) {
    const { storeGet, storeSet, fs: nodeFs, clipImgDir } = deps || {};
    if (typeof storeGet !== 'function' || typeof storeSet !== 'function' || !nodeFs)
        return;
    if (storeGet('settings.clipClearOnExit', false) !== true)
        return;
    let hist = [];
    try {
        hist = storeGet('clipHistory', []);
    }
    catch (e) {
        hist = [];
    }
    if (Array.isArray(hist))
        removeClipImages(hist, clipImgDir, nodeFs);
    try {
        storeSet('clipHistory', []);
    }
    catch (e) { /* 退出流程继续 */ }
}
