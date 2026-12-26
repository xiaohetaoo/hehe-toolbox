'use strict';
/* 更新替换/回滚 PowerShell 脚本生成器（lib/update-scripts.js）的行为测试：
 * 脚本内容本身就是交付物，逐项校验关键安全约束（等待旧进程、替换前复核、失败回滚并核摘要、失败留痕）。 */
const assert = require('assert');
const { t, done } = require('./lib/harness');
const { buildApplyScript, buildRollbackScript } = require('../lib/update-scripts.js');

const quote = (s) => "'" + String(s).replace(/'/g, "''") + "'";
const INFO = {
  pid: 4321,
  newExe: 'C:\\Temp\\new.exe',
  target: 'C:\\App\\hehe.exe',
  backup: 'C:\\App\\hehe.bak.exe',
  sha256: 'a'.repeat(64),
  size: 12345,
};
const apply = buildApplyScript(INFO, quote);
const lines = apply.split('\r\n');
const rollback = buildRollbackScript('C:\\App\\hehe.exe', 'C:\\App\\hehe.bak.exe', quote);
const rlines = rollback.split('\r\n');

t('US1 替换脚本等待旧进程退出并在替换前同时核对大小与摘要', () => {
  assert.ok(apply.includes('\r\n'), '应使用 CRLF 换行');
  assert.strictEqual(lines[0], '$ErrorActionPreference = "Stop"');
  assert.ok(lines.includes('function Get-Sha([string]$p) {'), '缺少 Get-Sha 回退实现');
  assert.ok(lines.includes('$targetPid = 4321'), '未等待目标 PID');
  assert.ok(lines.includes("$newExe = 'C:\\Temp\\new.exe'"));
  assert.ok(lines.includes("$target = 'C:\\App\\hehe.exe'"));
  assert.ok(lines.includes("$backup = 'C:\\App\\hehe.bak.exe'"));
  assert.ok(lines.includes("$expectedSha256 = '" + 'a'.repeat(64) + "'"));
  assert.ok(lines.includes('$expectedSize = 12345'));
  assert.ok(lines.some((l) => l.includes('AddSeconds(90)')), '等待旧进程缺少超时上限');
  assert.ok(lines.some((l) => l.includes('Get-Process -Id $targetPid') && l.includes('[DateTime]::Now -lt $deadline')), '应带截止时间等待旧进程');
  assert.ok(lines.some((l) => l.includes('Start-Sleep -Milliseconds 300')));
  assert.ok(lines.some((l) => l.includes('(Get-Item -LiteralPath $newExe).Length -ne $expectedSize') &&
    l.includes('(Get-Sha $newExe) -ne $expectedSha256') && l.includes(' -or ') && l.includes('throw')), '替换前必须同时校验大小与摘要（任一不符即拒绝）');
});

t('US2 替换前备份、复制后复核并在失败时回滚且校验恢复摘要', () => {
  assert.ok(lines.some((l) => l.includes('Copy-Item -LiteralPath $target -Destination ($backup + "." + $stamp) -Force')), '应保留带时间戳的历史备份');
  assert.ok(lines.some((l) => l.includes('Copy-Item -LiteralPath $target -Destination $backup -Force')), '应维护固定备份副本');
  const setReplacing = lines.findIndex((l) => l.trim() === '$replacing = $true');
  const copyNew = lines.findIndex((l) => l.includes('Copy-Item -LiteralPath $newExe -Destination $target -Force'));
  assert.ok(setReplacing > 0 && copyNew > setReplacing, '替换开始前应先置 $replacing 标志');
  assert.ok(lines.some((l) => l.includes('$dstLen -ne $srcLen') && l.includes('throw')), '替换后应校验大小');
  assert.ok(lines.some((l) => l.includes('(Get-Sha $target) -ne $expectedSha256') && l.includes('throw')), '替换后应校验摘要');
  assert.ok(lines.some((l) => l.includes('if ($replacing -and (Test-Path -LiteralPath $backup))')), '只有已开始替换且备份存在时才回滚');
  assert.ok(lines.includes('      $bh = Get-Sha $backup'));
  assert.ok(lines.includes('      $th = Get-Sha $target'));
  assert.ok(lines.some((l) => l.includes('if ($bh -eq $th) { $restoreOk = $true;')), '恢复后摘要一致才算恢复成功');
  assert.ok(lines.includes('      else { Add-Content -LiteralPath $log -Value "restore-hash-mismatch" }'));
  assert.ok(lines.some((l) => l.includes('if ($replacing -and -not $restoreOk)') && l.includes('manual-restore-required')), '未恢复成功时应提示人工恢复');
  assert.ok(lines.includes('  exit 1'));
});

t('US3 启动新版本并清理临时脚本，回滚脚本校验备份与摘要', () => {
  assert.ok(lines.some((l) => l.includes('Start-Process -FilePath $target; $launched = $true')), '替换成功后应启动目标程序');
  assert.ok(lines.includes('if (-not $launched) {') && lines.includes('  Add-Content -LiteralPath $log -Value "kept-new-exe-for-retry"'), '启动失败应保留新包重试');
  assert.ok(lines.some((l) => l.includes('else {') && l.includes('Remove-Item -LiteralPath $newExe')) || lines.includes('  try { if ($newExe -ne $target) { Remove-Item -LiteralPath $newExe -Force -ErrorAction SilentlyContinue } } catch {}'));
  assert.ok(apply.endsWith('Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue'), '替换脚本结束应自清理');

  assert.strictEqual(rlines[0], '$ErrorActionPreference = "Stop"');
  assert.ok(rlines.includes("$target = 'C:\\App\\hehe.exe'"));
  assert.ok(rlines.includes("$backup = 'C:\\App\\hehe.bak.exe'"));
  assert.ok(rlines.some((l) => l.includes('if (-not (Test-Path -LiteralPath $backup))') && l.includes('throw')), '备份不存在必须拒绝回滚');
  assert.ok(rlines.some((l) => l.includes('Stop-Process -Force') && l.includes('$_.Path -eq $target')), '回滚前应停止占用目标文件的进程');
  assert.ok(rlines.some((l) => l.includes('Start-Sleep -Milliseconds 800')));
  assert.ok(rlines.some((l) => l.includes('Copy-Item -LiteralPath $backup -Destination $target -Force')));
  assert.ok(rlines.some((l) => l.includes('if ($bh -ne $th) { throw')), '回滚后摘要不符必须报错');
  assert.ok(rlines.some((l) => l.includes('rolled-back:')), '成功回滚需写日志');
  assert.ok(rlines.some((l) => l.includes('rollback-failed:') && l.includes('exit 1')), '失败需记录并退出 1');
  assert.ok(rlines.some((l) => l.includes('try { Start-Process -FilePath $target } catch')), '回滚成功后再尝试启动');
});

done();
