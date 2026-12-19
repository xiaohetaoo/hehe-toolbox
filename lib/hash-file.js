'use strict';
/* 多算法文件哈希（从 ipc/fs-ops.js 拆出）：流式读取 + 进度 + 可取消。 */
function createHashFileMulti(deps) {
  const { fs, fsp, path, crypto, jobs, setLatestCancelable, send, nextJobSeq, HASH_ALGOS } = deps;
  return async function hashFileMulti(p, algos) {
    const list = (Array.isArray(algos) && algos.length ? algos : ['sha256']);
    for (const a of list) if (!HASH_ALGOS.includes(a)) throw new Error('不支持的算法: ' + a);
    const uniq = [...new Set(list)];
    const hashers = Object.fromEntries(uniq.map((a) => [a, crypto.createHash(a)]));
    const st = await fsp.stat(p);
    const id = 'job' + nextJobSeq();
    const cancelRef = { canceled: false };
    jobs.set(id, { cancel: () => { cancelRef.canceled = true; }, label: '哈希计算：' + path.basename(p) });
    setLatestCancelable(() => { cancelRef.canceled = true; });
    try {
      return await new Promise((resolve, reject) => {
        let done = 0, last = 0, settled = false;
        const rs = fs.createReadStream(p, { highWaterMark: 1 << 20 });
        const finish = (err, val) => {
          if (settled) return;
          settled = true;
          try { rs.destroy(); } catch (e) {}
          if (err) reject(err); else resolve(val);
        };
        rs.on('data', (chunk) => {
          if (cancelRef.canceled) return finish(new Error('已取消'));
          for (const a of uniq) hashers[a].update(chunk);
          done += chunk.length;
          if (Date.now() - last > 200) {
            last = Date.now();
            send('job:progress', { id, kind: 'hash', file: p, done, total: st.size });
          }
        });
        rs.on('end', () => {
          const hex = {};
          for (const a of uniq) hex[a] = hashers[a].digest('hex');
          finish(null, { hex, size: st.size });
        });
        rs.on('error', (err) => finish(err));
      });
    } finally { jobs.delete(id); }
  };
}
module.exports = { createHashFileMulti };