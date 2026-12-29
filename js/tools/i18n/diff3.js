/* 工具页文案「diff3」域：由 js/tools/i18n.js 在英文模式打开对应工具时按需加载。
 * 中文原文 → 英文；中文模式直接返回调用点字面量，不会加载本文件。 */
(function (root) {
    'use strict';
    root.ToolI18n.define('diff3', {
        '基准版本（两边共同的原稿）…': 'Base version (the original both sides started from)…',
        'A 的改法…': "A's changes…",
        'B 的改法…': "B's changes…",
        '读取失败：{e}': 'Read failed: {e}',
        '一致': 'Same',
        '两边都删了': 'Deleted on both',
        '仅 A 改': 'A only',
        '仅 B 改': 'B only',
        '冲突': 'Conflict',
        '两边改成一样': 'Both changed the same way',
        '行数不一致': 'Line count mismatch',
        '请至少填入基准版本与一份改法': 'Fill in the base version and at least one set of changes',
        '{n} 处冲突': '{n} conflict(s)',
        '无冲突': 'No conflicts',
        '仅 A 改 {n} 行': 'A only: {n} line(s)',
        '仅 B 改 {n} 行': 'B only: {n} line(s)',
        '两边改成一样 {n} 行': 'Both changed the same way: {n} line(s)',
        '行数不一致 {n} 行': 'Line count mismatch: {n} line(s)',
        '三份文本的行数不同。本工具按行号对齐，行数不一致的位置已标橙——那种情况下后面的行可能整体错位，建议先让三份文本行数一致再比。': 'The three texts have different line counts. This tool aligns by line number, and mismatched rows are marked in orange — after that point the rest may be shifted, so it is best to make the line counts match first.',
        /* 按内容对齐（LCS）之后新增的两条说明，以及空格位的占位文案。 */
        '文本行数过多，没有做内容对齐（按行号逐行比较）：插入/删除行之后的部分可能整体错位，建议拆小后再比。': 'Too many lines to align by content (comparing line by line instead): anything after an inserted or deleted line may be shifted, so compare smaller pieces.',
        '已按内容对齐：A / B 里与基准相同的行会自动配对，某一边插入或删除一行不会让后面整体错位。': 'Aligned by content: lines that match the base are paired automatically, so inserting or deleting one line does not shift everything after it.',
        '（无基准行）': '(no base line)',
        '（无）': '(none)',
        '行号': 'Line',
        '基准': 'Base',
        '只显示有差异的行及其前后 2 行（共 {total} 行，显示 {shown} 行）。': 'Showing only changed lines with 2 lines of context ({shown} of {total} lines shown).',
        '复制冲突行': 'Copy conflicting lines',
        '第 {n} 行：\n  A: {a}\n  基准: {base}\n  B: {b}': 'Line {n}:\n  A: {a}\n  Base: {base}\n  B: {b}',
        '没有冲突行': 'No conflicting lines',
        '基准版本（两边共同的原稿）': 'Base version (the original both sides started from)',
        '打开文件': 'Open file',
        'A 的改法': "A's changes",
        'B 的改法': "B's changes",
        '对比结果': 'Result',
        '开始对比': 'Compare',
        /* ---- 合并模式（v0.8.3）----
         * 这些文案是新增功能带的，不补进表里英文模式下会漏成中文
         * （test-tool-i18n 会红，这是它该做的事）。 */
        '进入合并模式': 'Merge mode',
        '合并结果': 'Merged result',
        '还有 {n} 行冲突未决定': '{n} conflict(s) still undecided',
        '所有冲突已决定': 'All conflicts decided',
        '（无此行）': '(no such line)',
        '删除': 'Delete',
        '全部采用 A': 'Take all from A',
        '全部采用 B': 'Take all from B',
        '复制': 'Copy',
        '另存为': 'Save as',
        '保存合并结果': 'Save merged result',
        '已保存：{p}': 'Saved: {p}',
        '保存失败：{e}': 'Save failed: {e}',
    });
})((typeof window !== 'undefined' ? window : globalThis));
