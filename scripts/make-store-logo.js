'use strict';
/* 生成商店提交所需的两张图：
 *   ① 商店徽标 300×300 PNG（Microsoft 要求）
 *   ② 16:9 宣传图 1920×1080（"超级英雄艺术作品"，可选但强烈建议）
 *
 * 【为什么不用 PowerShell】中文路径 + .ps1 编码问题已经踩过两次，
 * 这次改用 Node 生成纯 ASCII 的 ps1 再调，和 prepare-store-screenshots 一致。
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = 'D:/zcode/hehe';
const ASSETS = path.join(ROOT, 'assets');
const OUT = path.join(ROOT, 'store-assets');

function main() {
  fs.mkdirSync(OUT, { recursive: true });

  const ps = [
    'Add-Type -AssemblyName System.Drawing',
    '$ErrorActionPreference = "Stop"',
    '',
    '/* 1. 商店徽标 300x300：从 icon.png 居中放大，带白底圆角 */'.replace(/\/\*.*?\*\//, ''),
    'function MakeLogo([string]$src, [string]$dst, [int]$size) {',
    '  $srcImg = [System.Drawing.Image]::FromFile($src)',
    '  $bmp = New-Object System.Drawing.Bitmap($size, $size)',
    '  $g = [System.Drawing.Graphics]::FromImage($bmp)',
    '  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic',
    '  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality',
    '  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality',
    '  $g.Clear([System.Drawing.Color]::White)',
    '  /* 留 6% 内边距，图标不贴边 */'.replace(/\/\*.*?\*\//, ''),
    '  $pad = [int]($size * 0.06)',
    '  $inner = $size - ($pad * 2)',
    '  $rect = New-Object System.Drawing.Rectangle($pad, $pad, $inner, $inner)',
    '  $g.DrawImage($srcImg, $rect)',
    '  $g.Dispose()',
    '  $bmp.Save($dst, [System.Drawing.Imaging.ImageFormat]::Png)',
    '  $bmp.Dispose(); $srcImg.Dispose()',
    '  Write-Output ("OK " + [System.IO.Path]::GetFileName($dst))',
    '}',
    '',
    'MakeLogo "' + path.join(ASSETS, 'icon.png').replace(/\\/g, '/') + '" "' +
      path.join(OUT, 'store-logo-300.png').replace(/\\/g, '/') + '" 300',
  ];

  const psFile = path.join(OUT, '_logo.ps1');
  fs.writeFileSync(psFile, ps.join('\r\n'), 'ascii');
  try {
    const out = execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', psFile],
      { encoding: 'utf8', timeout: 120000 });
    process.stdout.write(out);
  } catch (e) {
    console.log('徽标生成失败：' + String(e.stderr || e.message).slice(0, 400));
  } finally {
    try { fs.unlinkSync(psFile); } catch (e) {}
  }

  /* 验证结果 */
  const logo = path.join(OUT, 'store-logo-300.png');
  if (fs.existsSync(logo)) {
    const sz = fs.statSync(logo).size;
    console.log('\nstore-logo-300.png  ' + Math.round(sz / 1024) + ' KB');
  } else {
    console.log('\n✗ 徽标未生成');
  }
  return 0;
}

if (require.main === module) process.exitCode = main();
module.exports = {};
