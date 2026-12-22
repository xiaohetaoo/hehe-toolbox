"use strict";
/* 更新替换与回滚的 PowerShell 脚本生成：纯字符串规则，不依赖 Electron、文件系统或全局状态。 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.buildApplyScript = buildApplyScript;
exports.buildRollbackScript = buildRollbackScript;
const SHA_HELPER = [
    'function Get-Sha([string]$p) {',
    '  $cmd = Get-Command Get-FileHash -ErrorAction SilentlyContinue',
    '  if ($cmd) { return (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash }',
    '  $sha = [System.Security.Cryptography.SHA256]::Create()',
    '  $fs = [System.IO.File]::Open($p, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)',
    '  try { return ([BitConverter]::ToString($sha.ComputeHash($fs)) -replace "-", "") } finally { $fs.Dispose(); $sha.Dispose() }',
    '}',
];
/** 生成替换脚本：等待旧进程退出、备份旧版、替换并复核摘要，失败时回滚并复核恢复结果。 */
function buildApplyScript(info, quote) {
    const lines = [
        '$ErrorActionPreference = "Stop"',
        /* 不能假定 Get-FileHash 一定可用：从 PowerShell 7 终端启动时继承的 PSModulePath 会让 5.1 找不到 Utility 模块。 */
        ...SHA_HELPER,
        '$targetPid = ' + info.pid,
        '$newExe = ' + quote(info.newExe),
        '$target = ' + quote(info.target),
        '$backup = ' + quote(info.backup),
        '$expectedSha256 = ' + quote(info.sha256),
        '$expectedSize = ' + info.size,
        '$replacing = $false',
        '$log = Join-Path $env:TEMP ("hehe-update-" + [DateTime]::Now.ToString("yyyyMMdd-HHmmss") + ".log")',
        'try {',
        '  $deadline = [DateTime]::Now.AddSeconds(90)',
        '  while ((Get-Process -Id $targetPid -ErrorAction SilentlyContinue) -and ([DateTime]::Now -lt $deadline)) { Start-Sleep -Milliseconds 300 }',
        '  Start-Sleep -Milliseconds 600',
        '  if ((Get-Item -LiteralPath $newExe).Length -ne $expectedSize -or (Get-Sha $newExe) -ne $expectedSha256) { throw "更新包在校验后发生变化，已拒绝替换" }',
        '  if (Test-Path -LiteralPath $target) {',
        '    $stamp = [DateTime]::Now.ToString("yyyyMMdd-HHmmss")',
        '    Copy-Item -LiteralPath $target -Destination ($backup + "." + $stamp) -Force',
        '    Copy-Item -LiteralPath $target -Destination $backup -Force',
        '  }',
        '  $srcLen = (Get-Item -LiteralPath $newExe).Length',
        '  $replacing = $true',
        '  Copy-Item -LiteralPath $newExe -Destination $target -Force',
        '  $dstLen = (Get-Item -LiteralPath $target).Length',
        '  if ($dstLen -ne $srcLen) { throw ("替换后大小不符：" + $dstLen + " != " + $srcLen) }',
        '  if ((Get-Sha $target) -ne $expectedSha256) { throw "替换后摘要不符" }',
        '  Add-Content -LiteralPath $log -Value ("replaced: " + $target)',
        '} catch {',
        '  Add-Content -LiteralPath $log -Value ("failed: " + $_.Exception.Message)',
        '  $restoreOk = $false',
        '  try {',
        '    if ($replacing -and (Test-Path -LiteralPath $backup)) {',
        '      Copy-Item -LiteralPath $backup -Destination $target -Force',
        '      $bh = Get-Sha $backup',
        '      $th = Get-Sha $target',
        '      if ($bh -eq $th) { $restoreOk = $true; Add-Content -LiteralPath $log -Value "restored-from-backup" }',
        '      else { Add-Content -LiteralPath $log -Value "restore-hash-mismatch" }',
        '    }',
        '  } catch { Add-Content -LiteralPath $log -Value ("restore-failed: " + $_.Exception.Message) }',
        '  if ($replacing -and -not $restoreOk) { Add-Content -LiteralPath $log -Value ("manual-restore-required: " + $backup) }',
        '  Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue',
        '  exit 1',
        '}',
        '$launched = $false',
        'try { Start-Process -FilePath $target; $launched = $true }',
        'catch { Add-Content -LiteralPath $log -Value ("launch-failed: " + $_.Exception.Message) }',
        'if (-not $launched) {',
        '  Add-Content -LiteralPath $log -Value "kept-new-exe-for-retry"',
        '} else {',
        '  try { if ($newExe -ne $target) { Remove-Item -LiteralPath $newExe -Force -ErrorAction SilentlyContinue } } catch {}',
        '}',
        'Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue',
    ];
    return lines.join('\r\n');
}
/** 生成手动回滚脚本：停旧进程、从备份还原并复核摘要，还原成功后再尝试启动。 */
function buildRollbackScript(target, backup, quote) {
    const lines = [
        '$ErrorActionPreference = "Stop"',
        ...SHA_HELPER,
        '$target = ' + quote(target),
        '$backup = ' + quote(backup),
        '$log = Join-Path $env:TEMP ("hehe-rollback-" + [DateTime]::Now.ToString("yyyyMMdd-HHmmss") + ".log")',
        'try {',
        '  if (-not (Test-Path -LiteralPath $backup)) { throw "备份文件不存在：$backup" }',
        '  Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $target } | Stop-Process -Force -ErrorAction SilentlyContinue',
        '  Start-Sleep -Milliseconds 800',
        '  Copy-Item -LiteralPath $backup -Destination $target -Force',
        '  $bh = Get-Sha $backup',
        '  $th = Get-Sha $target',
        '  if ($bh -ne $th) { throw "回滚后摘要不符：$target" }',
        '  Add-Content -LiteralPath $log -Value ("rolled-back: " + $target)',
        '} catch { Add-Content -LiteralPath $log -Value ("rollback-failed: " + $_.Exception.Message); exit 1 }',
        'try { Start-Process -FilePath $target } catch { Add-Content -LiteralPath $log -Value ("launch-failed: " + $_.Exception.Message) }',
    ];
    return lines.join('\r\n');
}
