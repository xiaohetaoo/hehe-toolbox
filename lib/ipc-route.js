"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DROP = exports.FALLBACK = exports.SENDER = void 0;
exports.pickSendTarget = pickSendTarget;
exports.SENDER = 'sender';
exports.FALLBACK = 'fallback';
exports.DROP = 'drop';
function pickSendTarget(sender) {
    if (!sender)
        return exports.FALLBACK;
    let dead = false;
    try {
        dead = !!sender.isDestroyed();
    }
    catch (e) {
        dead = true;
    }
    return dead ? exports.DROP : exports.SENDER;
}
