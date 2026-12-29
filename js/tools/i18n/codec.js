/* 工具页文案「codec」域：由 js/tools/i18n.js 在英文模式打开对应工具时按需加载。
 * 中文原文 → 英文；中文模式直接返回调用点字面量，不会加载本文件。 */
(function (root) {
    'use strict';
    root.ToolI18n.define('codec', {
        '原文': 'Source',
        'Base64': 'Base64',
        '解码模式': 'Decode mode',
        '编码模式': 'Encode mode',
        'Base64 输入': 'Base64 input',
        '解码结果': 'Decoded result',
        'URL 编码': 'URL encoding',
        ' 全量编码（含 : / ? 等保留字符）': ' Full encoding (including reserved chars like : / ?)',
        'Unicode 转义': 'Unicode escape',
        'HTML 转义': 'HTML escape',
        '还原': 'Unescape',
        '还原结果': 'Unescaped result',
        '文本': 'Text',
        '十六进制': 'Hexadecimal',
        '空格分隔': 'Space separated',
        '无分隔': 'No separator',
        '逗号分隔': 'Comma separated',
        '\\x 前缀': '\\x prefix',
        /* ---- 第十七轮补：编辑态的按钮、错误归因、结果区前缀此前是裸中文 ---- */
        '编码': 'Encode',
        '解码': 'Decode',
        '转义': 'Escape',
        '格式': 'Format',
        '注意：': 'Note: ',
        '解码失败：': 'Decode failed: ',
        '格式错误：': 'Format error: ',
        '（原始报错：{m}）': ' (original error: {m})',
        '这段内容不是 Base64（里面有中文或表情）。Base64 只包含 A-Z a-z 0-9 + / = 这些字符 —— 请确认你粘的是编码后的结果。': 'This is not Base64 — it contains Chinese text or emoji. Base64 only uses A-Z a-z 0-9 + / = — make sure you pasted the encoded result.',
        '这段内容里有不属于 Base64 的字符（只允许 A-Z a-z 0-9 + / =）。可能混入了中文标点、引号或说明文字。': 'This contains characters that are not valid Base64 (only A-Z a-z 0-9 + / = are allowed). Chinese punctuation, quotes or notes may have slipped in.',
        '无法解码为文本。请确认内容完整的 Base64（可能把原文当成了编码结果）。': 'Could not decode to text. Make sure the Base64 is complete (you may have pasted the original text instead of its encoding).',
        '这串字节不是合法的 UTF-8。如果原文是中文，多半是 GBK 编码（抓包、旧系统、记事本「ANSI」另存都是 GBK），本工具只做 UTF-8。': 'These bytes are not valid UTF-8. If the original text was Chinese it is probably GBK (packet captures, legacy systems and Notepad "ANSI" saves are all GBK); this tool only handles UTF-8.',
        '无效的十六进制输入：只能是 0-9 / a-f，且每字节两位（长度必须是偶数）': 'Invalid hex input: only 0-9 / a-f are allowed, two characters per byte (the length must be even)',
        'URL 解码失败：百分号转义不完整或字节序列不是合法的 UTF-8（例如 %ZZ，或 % 后不足两位十六进制数）。': 'URL decoding failed: incomplete percent-escape or an invalid UTF-8 byte sequence (for example %ZZ, or fewer than two hex digits after %).',
    });
})((typeof window !== 'undefined' ? window : globalThis));
