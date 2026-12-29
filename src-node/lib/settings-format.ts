/* 设置页快捷键错误文案（TypeScript 源）。 */
export function hotkeyErrorText(errors: unknown, T: (key: string) => string): string {
  const first = Array.isArray(errors) && errors[0] && typeof errors[0] === 'object' ? errors[0] as { reason?: unknown } : null;
  const reason = String((first && first.reason) || '');
  return reason === 'reserved' ? T('settings.hotkeyReserved')
    : reason === 'needs-modifier' ? T('settings.hotkeyNeedMod')
      : reason.startsWith('duplicate') ? T('settings.hotkeyDup')
        : T('settings.hotkeyBad');
}