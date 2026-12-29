"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.parseDshowDevices = parseDshowDevices;
function parseDshowDevices(text) {
    const audio = [], video = [];
    for (const line of String(text || '').split(/\r?\n/)) {
        const m = line.match(/"([^"]+)"\s*(?:\[(Audio|Video)\]|\((audio|video)\))\s*$/i);
        if (!m)
            continue;
        const name = m[1];
        const kind = String(m[2] || m[3] || '').toLowerCase();
        if (kind === 'audio') {
            if (!audio.includes(name))
                audio.push(name);
        }
        else if (!video.includes(name))
            video.push(name);
    }
    return { audio, video };
}
