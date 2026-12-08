'use strict';
const {createSuite,assert}=require('./lib/harness');
const {t,done}=createSuite({order:'sequential'});
const {download}=require('../lib/download');
const fs=require('fs'),path=require('path'),os=require('os'),http=require('http'),zlib=require('zlib');
const {rmDir}=require('./lib/test-fs');
async function serve(responder,run) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'hehe-download-test-')); const requests=[];
  const server=http.createServer((req,res)=>{requests.push(req.headers);responder(req,res,requests.length);});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try {await run({root,requests,url:`http://127.0.0.1:${server.address().port}/fixture`});}
  finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));rmDir(root);}
}
/* 【为什么不能 res.write('AAAA') 后定时 destroy —— 而要用 res.end('AAAA')】
 * write 的 4 字节只是进了 Node 的发送缓冲，destroy 在延时后执行 ——
 * 全量跑 185 个脚本时机器负载高，客户端可能只读到 3 字节连接就断了
 * （destroy 发 RST 会丢弃接收缓冲里未取走的数据）。于是断点保存为 3，
 * 第二个请求发 Range: bytes=3-，与断言 bytes=4- 不符，用例假失败。
 * 已实测：flush 回调 + 兜底延时在 --write 的高负载下仍偶发。
 *
 * 确定性写法是 res.end('AAAA')：声明 Content-Length: 8 却只发 4 字节，
 * end 触发正常 FIN —— 客户端**必然**先收满已发送的 4 字节，然后在
 * 期待剩余 4 字节时收到截断（fetch 抛 "terminated"）。
 * 没有任何时序依赖：无论机器多忙，"已收到 = 已发送" 恒成立。 */
function partial(res,etag) {
  res.writeHead(200,{'Content-Length':8,...(etag?{ETag:etag}:{})});
  res.end('AAAA');
}
const get=(url,out,ctrl=new AbortController())=>download(url,out,'test',ctrl,'fixture',{pause:async()=>{}});
t('相同 ETag 才续传，并携带 If-Range',()=>serve((req,res,n)=>{
  if(n===1)partial(res,'"one"');else{res.writeHead(206,{'Content-Length':4,'Content-Range':'bytes 4-7/8',ETag:'"one"'});res.end('BBBB');}
},async({root,url,requests})=>{
  const out=path.join(root,'out');await get(url,out);assert.strictEqual(await fs.promises.readFile(out,'utf8'),'AAAABBBB');
  assert.strictEqual(requests[1].range,'bytes=4-');assert.strictEqual(requests[1]['if-range'],'"one"');
}));
t('资源换版时从头下载，不拼接旧前缀',()=>serve((req,res,n)=>{
  if(n===1)partial(res,'"one"');else{res.writeHead(200,{'Content-Length':8,ETag:'"two"'});res.end('CCCCDDDD');}
},async({root,url})=>{const out=path.join(root,'out');await get(url,out);assert.strictEqual(await fs.promises.readFile(out,'utf8'),'CCCCDDDD');}));
t('错误版本或错误 Content-Range 的 206 被丢弃',async()=>{
  for(const range of ['bytes 4-7/8','bytes 0-3/8'])await serve((req,res,n)=>{
    if(n===1)partial(res,'"one"');else if(n===2){res.writeHead(206,{'Content-Length':4,'Content-Range':range,ETag:'"two"'});res.end('DDDD');}
    else{res.writeHead(200,{'Content-Length':8,ETag:'"two"'});res.end('CCCCDDDD');}
  },async({root,url,requests})=>{
    const out=path.join(root,'out');await get(url,out);assert.strictEqual(await fs.promises.readFile(out,'utf8'),'CCCCDDDD');assert.strictEqual(requests[2].range,undefined);
  });
});
t('无资源验证器时重下，416 后也清除断点',async()=>{
  for(const validator of [null,'"one"'])await serve((req,res,n)=>{
    if(n===1)partial(res,validator);else if(n===2&&validator){res.writeHead(416);res.end();}
    else{res.writeHead(200,{'Content-Length':8});res.end('CCCCDDDD');}
  },async({root,url,requests})=>{
    const out=path.join(root,'out');await get(url,out);assert.strictEqual(await fs.promises.readFile(out,'utf8'),'CCCCDDDD');assert.strictEqual(requests[requests.length-1].range,undefined);
  });
});
t('服务端压缩响应按解码后的内容下载，不错误比较压缩长度',()=>serve((req,res)=>{
  const bytes=zlib.gzipSync('TEXT'.repeat(1000));res.writeHead(200,{'Content-Encoding':'gzip','Content-Length':bytes.length});res.end(bytes);
},async({root,url})=>{const out=path.join(root,'out');await get(url,out);assert.strictEqual(await fs.promises.readFile(out,'utf8'),'TEXT'.repeat(1000));}));
t('取消后关闭句柄；临时删除失败会重试且不残留',()=>serve((req,res)=>{
  res.writeHead(200,{'Content-Length':100000,ETag:'"one"'});res.write('AAAA');
},async({root,url})=>{
  const original=fs.promises.rm;let failures=0;
  fs.promises.rm=async(file,...args)=>{if(String(file).startsWith(root)&&failures++<2)throw Object.assign(new Error('busy'),{code:'EPERM'});return original.call(fs.promises,file,...args);};
  try{
    const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),100);
    await assert.rejects(()=>get(url,path.join(root,'out'),ctrl),/取消/);clearTimeout(timer);
    assert.deepStrictEqual(await fs.promises.readdir(root),[]);assert.ok(failures>=3);
  }finally{fs.promises.rm=original;}
}));
t('目标文件已存在时覆盖下载（Windows 的 rename 不覆盖）',()=>serve((req,res)=>{
  res.writeHead(200,{'Content-Length':5});res.end('NEW!!');
},async({root,url})=>{
  const out=path.join(root,'out');
  /* 预置一个"用户以前的同名文件"：保存对话框确认覆盖后的真实状态 */
  fs.writeFileSync(out,'OLD-CONTENT');
  await get(url,out);
  assert.strictEqual(await fs.promises.readFile(out,'utf8'),'NEW!!');
  /* 让位用的 .hehe-dlbak-* 必须清掉 */
  assert.deepStrictEqual((await fs.promises.readdir(root)).filter(n=>n!=='out'),[]);
}));

t('盘上遗留的孤儿分片不会让下载永远 EEXIST',()=>serve((req,res)=>{
  res.writeHead(200,{'Content-Length':4});res.end('DATA');
},async({root,url})=>{
  const out=path.join(root,'out');
  /* 上次进程被强杀留下的 .part：owned=false 时用 'wx' 打开会 EEXIST，
   * 重试 6 次都失败 —— 用户看到「下载失败（已重试 6 次）：EEXIST」。 */
  const tmp=require('../lib/temp-names').downloadPart(out);
  fs.writeFileSync(tmp,'GARBAGE');
  await get(url,out);
  assert.strictEqual(await fs.promises.readFile(out,'utf8'),'DATA');
}));

t('下载期间新出现的同名文件不被覆盖',()=>serve((req,res)=>{
  setTimeout(()=>{res.writeHead(200,{'Content-Length':3});res.end('NEW');},120);
},async({root,url})=>{
  const out=path.join(root,'out');
  const run=get(url,out);
  await new Promise(r=>setTimeout(r,30));
  fs.writeFileSync(out,'LATE');
  await assert.rejects(()=>run,/下载期间已出现/);
  assert.strictEqual(await fs.promises.readFile(out,'utf8'),'LATE');
}));

t('目标路径本身就是目录时直接拒绝，不移动目录',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'hehe-download-dir-'));
  const out=path.join(root,'out');fs.mkdirSync(out);
  const marker=path.join(out,'keep.txt');fs.writeFileSync(marker,'KEEP');
  try{
    await assert.rejects(()=>get('http://127.0.0.1:1/unused',out),/目标路径是目录/);
    assert.ok(fs.statSync(out).isDirectory(),'原目录必须保留');
    assert.strictEqual(await fs.promises.readFile(marker,'utf8'),'KEEP');
  }finally{rmDir(root);}
});

t('下载期间文件被换成目录时拒绝，不把目录改名让位',()=>serve((req,res)=>{
  setTimeout(()=>{res.writeHead(200,{'Content-Length':3});res.end('NEW');},150);
},async({root,url})=>{
  const out=path.join(root,'out');
  fs.writeFileSync(out,'OLD');
  const run=get(url,out);
  await new Promise(r=>setTimeout(r,40));
  fs.rmSync(out,{force:true});
  fs.mkdirSync(out);
  const marker=path.join(out,'keep.txt');fs.writeFileSync(marker,'KEEP');
  await assert.rejects(()=>run,/变成了目录/);
  assert.ok(fs.statSync(out).isDirectory(),'目录必须还在原位置');
  assert.strictEqual(await fs.promises.readFile(marker,'utf8'),'KEEP');
  assert.deepStrictEqual((await fs.promises.readdir(root)).filter(n=>n!=='out'),[]);
}));

t('覆盖下载失败且回滚也失败时，明确保留原文件备份路径',()=>serve((req,res)=>{
  res.writeHead(200,{'Content-Length':3});res.end('NEW');
},async({root,url})=>{
  const out=path.join(root,'out');fs.writeFileSync(out,'OLD');
  const realRename=fs.promises.rename;let calls=0;
  fs.promises.rename=async(from,to,...rest)=>{
    calls++;
    /* 1: tmp -> dest 失败；2: dest -> bak 成功；3: tmp -> dest 再失败；
     * 4: bak -> dest 回滚失败。剩下的收尾改名（若有）恢复正常。 */
    if(calls===1||calls===3||calls===4){const e=new Error('locked');e.code='EPERM';throw e;}
    return realRename.call(fs.promises,from,to,...rest);
  };
  try{
    await assert.rejects(()=>get(url,out),/原文件已保全在/);
    const baks=(await fs.promises.readdir(root)).filter(n=>n.includes('.hehe-dlbak-'));
    assert.strictEqual(baks.length,1,'原文件备份应该保留一份');
    assert.strictEqual(await fs.promises.readFile(path.join(root,baks[0]),'utf8'),'OLD');
    assert.ok(!fs.existsSync(out),'新文件不应上位');
    const parts=(await fs.promises.readdir(root)).filter(n=>n.includes('.part-'));
    assert.deepStrictEqual(parts,[],'临时分片应清干净');
  }finally{fs.promises.rename=realRename;}
}));

t('下载收尾首次改名失败且目标刚出现时，不把它改名让位',()=>serve((req,res)=>{
  res.writeHead(200,{'Content-Length':3});res.end('NEW');
},async({root,url})=>{
  const out=path.join(root,'out');
  const realRename=fs.promises.rename;let calls=0;
  fs.promises.rename=async(from,to,...rest)=>{
    calls++;
    /* 第一次 tmp -> out 时模拟「目标刚好在这时出现」：旧实现会进入
     * dest -> bak 让位分支，把用户刚放下的 LATE 改名后删掉。 */
    if(calls===1&&to===out){fs.writeFileSync(out,'LATE');const e=new Error('locked');e.code='EPERM';throw e;}
    return realRename.call(fs.promises,from,to,...rest);
  };
  try{
    await assert.rejects(()=>get(url,out),/收尾期间已出现/);
    assert.strictEqual(await fs.promises.readFile(out,'utf8'),'LATE');
    assert.deepStrictEqual((await fs.promises.readdir(root)).filter(n=>n!=='out'),[],'不应留下备份或分片');
  }finally{fs.promises.rename=realRename;}
}));

t('让位后才被换掉时，把新文件恢复而不是删备份',()=>serve((req,res)=>{
  res.writeHead(200,{'Content-Length':3});res.end('NEW');
},async({root,url})=>{
  const out=path.join(root,'out');fs.writeFileSync(out,'OLD');
  const realRename=fs.promises.rename;let calls=0;
  fs.promises.rename=async(from,to,...rest)=>{
    calls++;
    if(calls===1){const e=new Error('locked');e.code='EPERM';throw e;}
    /* 第 2 次 out -> bak：模拟检查之后、rename 之前用户换了一个同名文件 */
    if(calls===2&&from===out){fs.rmSync(out,{force:true});fs.writeFileSync(out,'USER-NEW');}
    return realRename.call(fs.promises,from,to,...rest);
  };
  try{
    await assert.rejects(()=>get(url,out),/收尾期间被替换/);
    assert.strictEqual(await fs.promises.readFile(out,'utf8'),'USER-NEW','用户的新文件必须回到原路径');
    assert.deepStrictEqual((await fs.promises.readdir(root)).filter(n=>n!=='out'),[],'不应留下备份或分片');
  }finally{fs.promises.rename=realRename;}
}));

done();
