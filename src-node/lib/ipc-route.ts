/* 主进程推送事件目标选择（TypeScript 源）。 */
export type SendTarget = 'sender' | 'fallback' | 'drop';
export const SENDER: SendTarget = 'sender';
export const FALLBACK: SendTarget = 'fallback';
export const DROP: SendTarget = 'drop';
export interface SenderLike { isDestroyed: () => boolean }
export function pickSendTarget(sender?: SenderLike | null): SendTarget {
  if (!sender) return FALLBACK;
  let dead = false;
  try { dead = !!sender.isDestroyed(); } catch (e) { dead = true; }
  return dead ? DROP : SENDER;
}