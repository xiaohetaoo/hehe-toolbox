"use strict";
/* 安全的数学表达式求值器（不依赖 eval / Function）。 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.CONSTS = exports.FUNCS = void 0;
exports.tokenize = tokenize;
exports.evaluate = evaluate;
const FUNCS = Object.assign(Object.create(null), {
    sin: Math.sin, cos: Math.cos, tan: Math.tan,
    asin: Math.asin, acos: Math.acos, atan: Math.atan,
    log10: Math.log10, log: Math.log10, ln: Math.log,
    sqrt: Math.sqrt, abs: Math.abs,
    ceil: Math.ceil, floor: Math.floor, round: Math.round,
    exp: Math.exp,
});
exports.FUNCS = FUNCS;
const CONSTS = Object.assign(Object.create(null), { pi: Math.PI, e: Math.E });
exports.CONSTS = CONSTS;
const has = (tbl, k) => Object.prototype.hasOwnProperty.call(tbl, k);
function tokenize(src) {
    const s = String(src || '')
        .replace(/×/g, '*').replace(/÷/g, '/').replace(/，/g, ',');
    const tokens = [];
    let i = 0;
    while (i < s.length) {
        const c = s[i];
        if (/[\s]/.test(c)) {
            i++;
            continue;
        }
        if (c === '_') {
            i++;
            continue;
        }
        if (/[0-9.]/.test(c)) {
            let j = i;
            while (j < s.length && /[0-9._]/.test(s[j]))
                j++;
            if (j < s.length && (s[j] === 'e' || s[j] === 'E')) {
                let k = j + 1;
                if (k < s.length && (s[k] === '+' || s[k] === '-'))
                    k++;
                let d = k;
                while (d < s.length && /[0-9]/.test(s[d]))
                    d++;
                if (d > k)
                    j = d;
            }
            const numRaw = s.slice(i, j);
            const numStr = numRaw.replace(/_/g, '');
            if (!/^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(numStr)) {
                throw new Error('数字格式无效: ' + numRaw);
            }
            tokens.push({ t: 'num', v: parseFloat(numStr) });
            i = j;
            continue;
        }
        if (/[A-Za-z]/.test(c)) {
            let j = i;
            while (j < s.length && /[A-Za-z0-9]/.test(s[j]))
                j++;
            const raw = s.slice(i, j);
            const word = raw.toLowerCase();
            if (has(FUNCS, word)) {
                tokens.push({ t: 'func', v: word });
                i = j;
                continue;
            }
            if (has(CONSTS, word)) {
                tokens.push({ t: 'const', v: word });
                i = j;
                continue;
            }
            throw new Error('不支持的函数或常量: ' + s.slice(i, j));
        }
        if ('+-*/%^()'.includes(c)) {
            tokens.push({ t: 'op', v: c });
            i++;
            continue;
        }
        throw new Error('不支持的字符: ' + c);
    }
    return tokens;
}
function parse(tokens) {
    let pos = 0;
    const peek = () => tokens[pos];
    const next = () => tokens[pos++];
    function primary() {
        const tk = peek();
        if (!tk)
            throw new Error('表达式不完整');
        if (tk.t === 'num') {
            next();
            return tk.v;
        }
        if (tk.t === 'const') {
            next();
            return CONSTS[tk.v];
        }
        if (tk.t === 'func') {
            const name = next().v;
            if (!peek() || peek().v !== '(')
                throw new Error('函数 ' + name + ' 后需要括号');
            next();
            const arg = addSub();
            if (!peek() || peek().v !== ')')
                throw new Error('括号不匹配');
            next();
            return FUNCS[String(name)](arg);
        }
        if (tk.t === 'op' && tk.v === '(') {
            next();
            const v = addSub();
            if (!peek() || peek().v !== ')')
                throw new Error('括号不匹配');
            next();
            return v;
        }
        throw new Error('表达式无效');
    }
    function unary() {
        const tk = peek();
        if (tk && tk.t === 'op' && (tk.v === '-' || tk.v === '+')) {
            next();
            const v = unary();
            return tk.v === '-' ? -v : v;
        }
        return power();
    }
    function power() {
        const base = primary();
        const tk = peek();
        if (tk && tk.t === 'op' && tk.v === '^') {
            next();
            const exp = unary();
            return Math.pow(base, exp);
        }
        if (tk && tk.t === 'op' && tk.v === '*') {
            const save = pos;
            next();
            if (peek() && peek().t === 'op' && peek().v === '*') {
                next();
                const exp = unary();
                return Math.pow(base, exp);
            }
            pos = save;
        }
        return base;
    }
    function mulDiv() {
        let v = unary();
        while (true) {
            const tk = peek();
            if (!tk || tk.t !== 'op')
                break;
            if (tk.v === '*') {
                next();
                v = v * unary();
            }
            else if (tk.v === '/') {
                next();
                v = v / unary();
            }
            else if (tk.v === '%') {
                next();
                v = v % unary();
            }
            else
                break;
        }
        return v;
    }
    function addSub() {
        let v = mulDiv();
        while (true) {
            const tk = peek();
            if (!tk || tk.t !== 'op')
                break;
            if (tk.v === '+') {
                next();
                v = v + mulDiv();
            }
            else if (tk.v === '-') {
                next();
                v = v - mulDiv();
            }
            else
                break;
        }
        return v;
    }
    const val = addSub();
    if (pos < tokens.length)
        throw new Error('表达式尾部有多余内容');
    return val;
}
function normalizePercent(tokens) {
    const operandAt = (i) => {
        const tk = tokens[i];
        if (!tk)
            return null;
        if (tk.t === 'num' || tk.t === 'const')
            return { len: 1, isPercentCandidate: false };
        if (tk.t === 'func') {
            let depth = 0;
            for (let k = i + 1; k < tokens.length; k++) {
                const t = tokens[k];
                if (t.t === 'op' && t.v === '(')
                    depth++;
                else if (t.t === 'op' && t.v === ')') {
                    depth--;
                    if (depth === 0)
                        return { len: k - i + 1, isPercentCandidate: false };
                }
            }
            return null;
        }
        if (tk.t === 'op' && tk.v === '(') {
            let depth = 0;
            for (let k = i; k < tokens.length; k++) {
                const t = tokens[k];
                if (t.t === 'op' && t.v === '(')
                    depth++;
                else if (t.t === 'op' && t.v === ')') {
                    depth--;
                    if (depth === 0)
                        return { len: k - i + 1, isPercentCandidate: false };
                }
            }
            return null;
        }
        if (tk.t === 'op' && (tk.v === '-' || tk.v === '+')) {
            const inner = operandAt(i + 1);
            if (!inner)
                return null;
            return { len: 1 + inner.len, isPercentCandidate: false };
        }
        return null;
    };
    const isPercentAt = (i) => {
        const tk = tokens[i];
        if (!tk || tk.t !== 'op' || tk.v !== '%')
            return false;
        const prevPct = tokens[i - 1];
        if (prevPct && prevPct.t === 'op' && prevPct.v === '%')
            return false;
        const prev = tokens[i - 1];
        if (!prev)
            return false;
        const prevIsOperandEnd = prev.t === 'num' || prev.t === 'const'
            || (prev.t === 'op' && prev.v === ')');
        if (!prevIsOperandEnd)
            return false;
        const next = tokens[i + 1];
        if (!next)
            return true;
        if (next.t === 'op' && next.v === ')')
            return true;
        if (next.t === 'op' && (next.v === '*' || next.v === '/' || next.v === '^'))
            return true;
        const op = operandAt(i + 1);
        if (!op)
            return true;
        const after = tokens[i + 1 + op.len];
        if (after && after.t === 'op' && after.v === '%')
            return true;
        return false;
    };
    const out = [];
    for (let i = 0; i < tokens.length; i++) {
        if (isPercentAt(i)) {
            let start = out.length - 1;
            if (start >= 0 && out[start].t === 'op' && out[start].v === ')') {
                let depth = 0;
                while (start >= 0) {
                    const t = out[start];
                    if (t.t === 'op' && t.v === ')')
                        depth++;
                    else if (t.t === 'op' && t.v === '(') {
                        depth--;
                        if (depth === 0)
                            break;
                    }
                    start--;
                }
                if (start < 0) {
                    out.push(tokens[i]);
                    continue;
                }
                if (start > 0 && out[start - 1].t === 'func')
                    start--;
            }
            const operand = out.slice(start);
            out.length = start;
            out.push({ t: 'op', v: '(' }, ...operand, { t: 'op', v: '/' }, { t: 'num', v: 100 }, { t: 'op', v: ')' });
            continue;
        }
        out.push(tokens[i]);
    }
    return out;
}
function evaluate(expr) {
    const src = String(expr == null ? '' : expr).trim();
    if (!src)
        throw new Error('表达式为空');
    const tokens = normalizePercent(tokenize(src));
    let v;
    try {
        v = parse(tokens);
    }
    catch (err) {
        const msg = err && typeof err === 'object' && 'message' in err ? String(err.message || '') : '';
        const isOverflow = err instanceof RangeError || /call stack/i.test(msg);
        if (!isOverflow)
            throw err;
        throw new Error('表达式嵌套太深，超出可计算范围（可以先算内层，再代回外层）');
    }
    if (typeof v !== 'number' || !Number.isFinite(v))
        throw new Error('无法计算（除数为 0 或结果溢出）');
    return v;
}
