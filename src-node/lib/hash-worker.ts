/* 文件哈希 worker：在独立线程流式读取文件并计算多种摘要，进度按 100ms 节流。 */
import fs = require('fs');
import crypto = require('crypto');
import path = require('path');
import wt = require('worker_threads');
const { parentPort, workerData } = wt;

interface HashWorkerData {
  file: string;
  algos: string[];
}

interface HashResultMessage {
  type: 'result';
  hex: Record<string, string>;
  size: number;
}

interface HashProgressMessage {
  type: 'progress';
  done: number;
  total: number;
}

type HashOutMessage = HashResultMessage | HashProgressMessage;

const data = workerData as HashWorkerData;
const port = parentPort;
if (!port) throw new Error('hash-worker 必须由 worker_threads 启动');

const file = data.file;
const algos = Array.isArray(data.algos) ? data.algos : [];
const hashers = new Map<string, crypto.Hash>();
for (const a of algos) hashers.set(a, crypto.createHash(a));

fs.stat(file, (statErr, st) => {
  if (statErr) {
    throw statErr;
  }
  const total = st.size;
  let done = 0;
  let lastSent = 0;
  const rs = fs.createReadStream(file, { highWaterMark: 1 << 20 });
  rs.on('data', (chunk: string | Buffer) => {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    for (const h of hashers.values()) h.update(buf);
    done += buf.length;
    const now = Date.now();
    if (now - lastSent >= 100) {
      lastSent = now;
      const msg: HashProgressMessage = { type: 'progress', done, total };
      port.postMessage(msg);
    }
  });
  rs.on('error', (err: Error) => {
    throw err;
  });
  rs.on('end', () => {
    const hex: Record<string, string> = {};
    for (const [a, h] of hashers) hex[a] = h.digest('hex');
    const msg: HashResultMessage = { type: 'result', hex, size: total };
    port.postMessage(msg);
  });
});

/* 保持 path 引用以兼容类型解析并避免未使用告警。 */
void path;