'use strict';
/* 把 13 张全屏截图处理成商店素材：裁任务栏 + 缩放到 1920×1200。
 *
 * ============ 两个踩过的坑 ============
 * ① 用户给的原始文件在 `C:\des\新建文件夹`（中文路径）。
 *    PowerShell 5.1 读 .ps1 时按系统代码页解析，中文路径在脚本里变成乱码，
 *    System.Drawing.Image.FromFile 报 "Illegal characters in path"。
 *    解法：先把图片复制到工作区的纯 ASCII 目录，再处理。
 * ② 不要在 .ps1 文件里写中文注释 —— 同样会被按错误编码读成乱码，
 *    导致语法错误。所以这个脚本**只生成纯 ASCII 的 PowerShell**。
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const SRC = 'D:/zcode/hehe/.tmp-shots-raw';
const OUT = 'D:/zcode/hehe/store-assets/screenshots';

/* 任务栏高度（1600 高的屏幕，任务栏约 108 物理像素） */
const TASKBAR_H = 108;

/* 页面顺序：首页第一张（用户第一眼该看到主界面），其余按模块逻辑排。
 *
 * 【只取 10 张】实测商店截图上限是 10（界面提示"最多 30"但加到第 10 张
 * 「+」位就消失了，保存重进也不恢复）。所以砍掉工具数最少的三个模块
 * （安全与密码 3 个 / 快捷启动 2 个 / 生活辅助 4 个）—— 它们在首页的
 * 「按分类浏览」里仍有卡片和简介，用户能看到存在。 */
const MAP = [
  ['image_403.png', '01-home.png'],
  ['image_392.png', '02-favorites.png'],
  ['image_391.png', '03-settings.png'],
  ['image_402.png', '04-module-system.png'],
  ['image_401.png', '05-module-file.png'],
  ['image_400.png', '06-module-text.png'],
  ['image_399.png', '07-module-net.png'],
  ['image_398.png', '08-module-dev.png'],
  ['image_397.png', '09-module-media.png'],
  ['image_396.png', '10-module-office.png'],
  /* 11-13（安全与密码 / 快捷启动 / 生活辅助）不上传：商店上限 10 张。
   * 这三个模块的工具数最少，且首页分类卡片里仍有入口。 */
];

function main() {
  fs.mkdirSync(OUT, { recursive: true });
  for (const f of fs.readdirSync(OUT)) {
    if (f.endsWith('.png')) { try { fs.unlinkSync(path.join(OUT, f)); } catch (e) {} }
  }

  /* 【只生成纯 ASCII 的 PowerShell】不写任何中文，避免编码问题 */
  const ps = [
    'Add-Type -AssemblyName System.Drawing',
    '$ErrorActionPreference = "Stop"',
    'function Proc([string]$src, [string]$dst, [int]$cropBottom) {',
    '  $img = [System.Drawing.Image]::FromFile($src)',
    '  $w = $img.Width',
    '  $h = $img.Height - $cropBottom',
    '  $bmp = New-Object System.Drawing.Bitmap(1920, 1200)',
    '  $g = [System.Drawing.Graphics]::FromImage($bmp)',
    '  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic',
    '  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality',
    '  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality',
    '  $rect = New-Object System.Drawing.Rectangle(0, 0, 1920, 1200)',
    '  $g.DrawImage($img, $rect, 0, 0, $w, $h, [System.Drawing.GraphicsUnit]::Pixel)',
    '  $g.Dispose()',
    '  $bmp.Save($dst, [System.Drawing.Imaging.ImageFormat]::Png)',
    '  $bmp.Dispose()',
    '  $img.Dispose()',
    '  Write-Output ("OK " + [System.IO.Path]::GetFileName($dst))',
    '}',
  ];

  let n = 0;
  for (const [src, dst] of MAP) {
    const s = path.join(SRC, src).replace(/\\/g, '/');
    const d = path.join(OUT, dst).replace(/\\/g, '/');
    if (!fs.existsSync(s)) { console.log('  缺文件: ' + src); continue; }
    ps.push('Proc "' + s + '" "' + d + '" ' + TASKBAR_H);
    n++;
  }
  if (!n) { console.log('没有可处理的文件'); return 1; }

  const psFile = path.join(OUT, '_proc.ps1');
  /* 【必须写 ASCII】fs.writeFileSync 默认 utf8，而内容全是 ASCII，等价 */
  fs.writeFileSync(psFile, ps.join('\r\n'), 'ascii');

  let out = '';
  try {
    out = execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', psFile],
      { encoding: 'utf8', timeout: 240000 });
    process.stdout.write(out);
  } catch (e) {
    console.log('处理失败：' + String(e.stderr || e.message).slice(0, 500));
  } finally {
    try { fs.unlinkSync(psFile); } catch (e) {}
  }

  console.log('\n=== 产物 ===');
  const files = fs.readdirSync(OUT).filter((f) => f.endsWith('.png')).sort();
  for (const f of files) {
    console.log('  ' + f.padEnd(26) + Math.round(fs.statSync(path.join(OUT, f)).size / 1024) + ' KB');
  }
  console.log('\n共 ' + files.length + ' / ' + MAP.length + ' 张 → store-assets/screenshots/');
  return files.length === MAP.length ? 0 : 1;
}

if (require.main === module) process.exitCode = main();
module.exports = { MAP, TASKBAR_H, OUT };
