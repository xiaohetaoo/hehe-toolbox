/* 开发环境 IPC 域的类型契约（从 env-manager.ts 抽出，运行时无产物）。 */
export interface Runtime {
  id: string; name?: string; version: string; url: string; sha256: string; archive: string;
  stripTop?: unknown; binDirs?: string[]; env?: Record<string, string>;
  [key: string]: unknown;
}
export interface InstallLayout { dir: string; versionDir?: string }
export interface EnvCatalogLib {
  getRuntimes(): Runtime[];
  findRuntime(id: string): Runtime | null;
  safeVersion(version: string): string;
  installLayout(userDataDir: string, runtime: Runtime): InstallLayout;
  binPaths(installDir: string, runtime: Runtime): string[];
  envPairs(installDir: string, runtime: Runtime): Record<string, string>;
}
export interface EnvPathLib {
  prependEntries(current: string | null | undefined, entries: string[]): { value: string; added: string[] };
  removeEntries(current: string, entries: string[]): { value: string; removed: string[] };
  pathTooLong(value: unknown, limit?: number): boolean;
}
export interface PyLauncherEntry { version: string; path: string; isDefault: boolean }
export interface EnvDetectLib {
  parseWherePaths(text: string): string[];
  parsePyLauncher(text: string): PyLauncherEntry[];
  parseNodeVersion(text: string): string;
  parseJavaVersion(text: string): string;
  parseGccVersion(text: string): string;
  summarize(id: string, facts: { paths: string[]; version?: string; source?: string }): Record<string, unknown>;
}
export interface PathGuardLib { checkFileName(name: string): { reason?: string } | null }
export interface ChannelsLike {
  ENV: { CATALOG: string; DETECT: string; INSTALL: string; REMOVE: string; CLEAN: string; APPLY: string; UNAPPLY: string; OPEN_TERMINAL: string };
}
export interface CmdResult { code: number; stdout?: string; stderr?: string }
export interface RunOpts { timeout?: number; allowNonZero?: boolean }
export interface UserEnv { path: string; pathKind: string; vars: Record<string, string>; varKinds: Record<string, string> }
export interface EnvWriteVar { name: string; value: string; kind: string }
export interface WriteSpec { pathValue?: string | null; pathKind?: string; vars?: EnvWriteVar[]; removeVars?: string[] }
export interface UserEnvIO { read?: () => UserEnv | Promise<UserEnv>; write?: (spec: WriteSpec) => unknown }
export interface EnvInstalledEntry { version: string; dir: string; at?: number; sha256?: string; [key: string]: unknown }
export interface AppliedState { ids?: string[]; entries?: string[]; vars?: Record<string, string>; pathLength?: number; at?: number; [key: string]: unknown }
export interface BackupEntry { value: string; kind: string }
export interface ApplyResult { appliedIds: string[]; pathLength?: number; warnings: string[] }
export interface InstallOpts { applyPath?: boolean; [key: string]: unknown }
export interface EnvManagerDeps {
  handle: <A extends unknown[]>(channel: string, fn: (e: unknown, ...args: A) => unknown) => unknown;
  send?: (event: string, data?: unknown) => void;
  jobs: { set(id: string, job: { cancel: () => void }): unknown; delete(id: string): unknown };
  nextJobSeq: () => number;
  setLatestCancelable: (fn: () => void) => void;
  downloadToFile: (url: string, dest: string, jobId: string, ctrl: AbortController, label?: string) => Promise<unknown>;
  userDataDir: () => string;
  runCmd: (cmd: string, args: string[], opts?: RunOpts) => Promise<CmdResult>;
  storeGet: (key: string, def?: unknown) => unknown;
  storeSet: (key: string, value: unknown) => unknown;
  psSingleQuote: (s: string) => string;
  moveFile: (src: string, dst: string) => Promise<unknown>;
  userEnvIO?: UserEnvIO;
}
export type Stats = import('fs').Stats;
export type Dirent = import('fs').Dirent;