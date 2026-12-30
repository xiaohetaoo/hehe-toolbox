"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerFsCrypt = registerFsCrypt;
function registerFsCrypt(api) {
    const { handle, CH, fs, fsp, path, crypto, jobs, setLatestCancelable, send, ctx, pathGuard, tempNames } = api;
    const HASH_ALGOS = ['md5', 'sha1', 'sha256', 'sha512'];
    const hashFileMulti = require('../lib/hash-file').createHashFileMulti({
        fs, fsp, path, crypto, jobs, setLatestCancelable, send,
        nextJobSeq: () => ctx.nextJobSeq(), HASH_ALGOS,
    });
    handle(CH.FS.HASH_FILE_MULTI, async (e, p, algos) => hashFileMulti(p, algos));
    /* 单算法通道 fs:hash-text 已移除，理由同上：文本页走 -multi 版本。 */
    // 一次算多个算法：文本页每次输入都要出 3 个摘要；大文本分片计算并让出事件循环（lib/hash-text.js）
    handle(CH.FS.HASH_TEXT_MULTI, (e, text, algos = ['md5', 'sha1', 'sha256']) => require('../lib/hash-text').hashTextMulti(text, algos, HASH_ALGOS));
    const ENC_MAGIC = Buffer.from('HEHEENC1');
    const ENC_MAGIC_V2 = Buffer.from('HEHEENC2');
    function deriveKey(password, salt) { return crypto.scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 }); }
    async function cryptStream(p, outPath, password, decrypt) {
        const st = await fsp.stat(p);
        const overwriteBad = pathGuard.checkOverwritable(outPath);
        if (overwriteBad)
            throw pathGuard.err(overwriteBad.code, overwriteBad.reason);
        const nameBad = pathGuard.checkFileName(path.basename(String(outPath || '')));
        if (nameBad)
            throw pathGuard.err(nameBad.code, nameBad.reason);
        if (path.resolve(p) === path.resolve(outPath))
            throw new Error('输出路径不能与源文件相同');
        // Windows 大小写不敏感 + 结尾点/空格差异：realpath 归一后按小写比较，防止同名变体绕过
        let sameFile = false;
        try {
            sameFile = pathGuard.canonical(p) === pathGuard.canonical(outPath);
        }
        catch (e) { /* 输出目录尚不存在等情况按字符串比较兜底 */ }
        if (sameFile)
            throw new Error('输出路径不能与源文件相同');
        function createEncryptState() {
            const salt = crypto.randomBytes(16), iv = crypto.randomBytes(16), header = Buffer.concat([ENC_MAGIC_V2, salt, iv]);
            const cipher = crypto.createCipheriv('aes-256-gcm', deriveKey(password, salt), iv);
            cipher.setAAD(header);
            return { cipher, header };
        }
        async function readDecryptState() {
            // 先读取 40 字节文件头，再从第 40 字节起进入解密管道
            const MIN_ENC_SIZE = 40 + 16;
            if (st.size < MIN_ENC_SIZE)
                throw new Error('文件不完整：加密文件至少应有 ' + MIN_ENC_SIZE + ' 字节（当前 ' + st.size + ' 字节），可能下载或复制时被截断');
            const fh = await fsp.open(p, 'r');
            const head = Buffer.alloc(40);
            let authenticated = false, cipher, srcEnd = st.size - 1;
            try {
                const { bytesRead } = await fh.read(head, 0, 40, 0);
                if (bytesRead < 40)
                    throw new Error('文件不完整：无法读取完整的加密文件头（只读到 ' + bytesRead + ' 字节）');
                authenticated = head.subarray(0, 8).equals(ENC_MAGIC_V2);
                if (authenticated) {
                    const tag = Buffer.alloc(16);
                    const tail = await fh.read(tag, 0, 16, st.size - 16);
                    if (tail.bytesRead !== 16)
                        throw new Error('文件不完整：缺少认证标签');
                    cipher = crypto.createDecipheriv('aes-256-gcm', deriveKey(password, head.subarray(8, 24)), head.subarray(24, 40));
                    cipher.setAAD(head);
                    cipher.setAuthTag(tag);
                    srcEnd = st.size - 17;
                }
                else {
                    if (!head.subarray(0, 8).equals(ENC_MAGIC))
                        throw new Error('不是有效的核核加密文件（缺少文件头）');
                    if (typeof console !== 'undefined' && console.warn)
                        console.warn('[security] 正在解密已弃用的旧版 AES-CBC 文件（无完整性认证），请重新加密升级');
                    cipher = crypto.createDecipheriv('aes-256-cbc', deriveKey(password, head.subarray(8, 24)), head.subarray(24, 40));
                }
            }
            finally {
                await fh.close().catch(() => { });
            }
            return { cipher, srcStart: 40, srcEnd, authenticated };
        }
        let srcStart = 0, srcEnd = st.size - 1;
        let cipher, header = null, authenticated = true;
        if (!decrypt) {
            const s = createEncryptState();
            cipher = s.cipher;
            header = s.header;
        }
        else {
            const s = await readDecryptState();
            cipher = s.cipher;
            srcStart = s.srcStart;
            srcEnd = s.srcEnd;
            authenticated = s.authenticated;
        }
        const id = 'crypt' + ctx.nextJobSeq();
        const cancelRef = { canceled: false };
        const cancel = () => { cancelRef.canceled = true; };
        jobs.set(id, { cancel, label: (decrypt ? '解密文件：' : '加密文件：') + path.basename(p) });
        setLatestCancelable(cancel);
        const rs = srcEnd < srcStart ? require('stream').Readable.from([]) : fs.createReadStream(p, { highWaterMark: 1 << 20, start: srcStart, end: srcEnd });
        /* 先写同目录临时文件，成功后才改名到 outPath；失败时只清自己的临时文件，不碰目标原文件。 */
        const cryptTmp = tempNames.cryptTmp(outPath);
        let ws;
        let cryptOwned = false;
        try {
            /* 同步排他建好临时文件再交给 WriteStream：若等异步 open 事件才标 cryptOwned，
             * 刚建好就失败时不会清理，会在用户目录留下孤儿加密临时文件。 */
            const fd = fs.openSync(cryptTmp, 'wx');
            cryptOwned = true;
            ws = fs.createWriteStream(cryptTmp, { fd, autoClose: true });
        }
        catch (err) {
            rs.destroy();
            jobs.delete(id);
            throw err;
        }
        if (header)
            ws.write(header);
        let done = 0, lastCryptEmit = 0;
        const total = Math.max(1, srcEnd - srcStart + 1);
        rs.on('data', (chunk) => {
            if (cancelRef.canceled) {
                try {
                    rs.destroy(new Error('已取消'));
                }
                catch (e) { }
                return;
            }
            done += chunk.length;
            const now = Date.now();
            if (now - lastCryptEmit > 200) {
                lastCryptEmit = now;
                /* id 是任务 id（指示器/取消用），file 是源路径（渲染层按它认自己的进度） */
                send('job:progress', { id, kind: 'crypt', file: p, done, total });
            }
        });
        async function executeCrypt() {
            try {
                await new Promise((resolve, reject) => {
                    require('stream').pipeline(rs, cipher, ws, (err) => (err ? reject(err) : resolve()));
                });
                if (!decrypt)
                    await fsp.appendFile(cryptTmp, cipher.getAuthTag());
                await fsp.rename(cryptTmp, outPath);
            }
            catch (err) {
                // 只清理我们自己的临时文件；目标位置的原有文件保持不动
                try {
                    if (cryptOwned)
                        fs.rmSync(cryptTmp, { force: true });
                }
                catch (e) { }
                if (cancelRef.canceled)
                    throw new Error('已取消');
                if (decrypt && /bad decrypt|BAD_DECRYPT|wrong final block|authenticate/i.test(String(err.message)))
                    throw new Error('解密失败：密码错误或文件已损坏');
                throw err;
            }
            finally {
                jobs.delete(id);
            }
        }
        await executeCrypt();
        return { outPath, size: (await fsp.stat(outPath)).size, authenticated, legacy: decrypt && !authenticated };
    }
    handle(CH.FS.ENCRYPT_FILE, async (e, p, outPath, password) => {
        if (typeof password !== 'string' || !password)
            throw new Error('请输入密码');
        return await cryptStream(p, outPath, password, false);
    });
    handle(CH.FS.DECRYPT_FILE, async (e, p, outPath, password) => {
        if (typeof password !== 'string' || !password)
            throw new Error('请输入密码');
        return await cryptStream(p, outPath, password, true);
    });
}
