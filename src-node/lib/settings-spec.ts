export interface SettingsSectionDef {
  id: string;
  nameKey: string;
  icon: string;
}

export interface SettingsSection {
  id: string;
  name: string;
  icon: string;
}

export interface PrefGroup {
  title: string;
  keys: string[];
}

export const _SECTIONS: SettingsSectionDef[] = [
  { id: 'general', nameKey: 'settings.general', icon: 'settings' },
  { id: 'tray', nameKey: 'settings.trayMenu', icon: 'list' },
  { id: 'superdrop', nameKey: 'settings.superDrop', icon: 'upload' },
  { id: 'deps', nameKey: 'settings.deps', icon: 'download' },
  { id: 'defaults', nameKey: 'settings.defaults', icon: 'grid' },
  { id: 'appearance', nameKey: 'settings.appearance', icon: 'sun' },
  { id: 'danger', nameKey: 'settings.danger', icon: 'alert' },
  { id: 'data', nameKey: 'settings.data', icon: 'shield' },
  { id: 'hidden', nameKey: 'settings.hidden', icon: 'eye-off' },
  { id: 'about', nameKey: 'settings.about', icon: 'info' },
];

export const _PREF_GROUPS: PrefGroup[] = [
  {
    title: 'settings.prefGroup.clip',
    keys: ['clipHistoryLimit', 'clipTextLimitKB'],
  },
  {
    title: 'settings.prefGroup.home',
    keys: ['recentLimit'],
  },
  {
    title: 'settings.prefGroup.toolDefaults',
    keys: ['imgCompressQuality', 'recFps'],
  },
  {
    title: 'settings.prefGroup.update',
    keys: ['updateTtlHours', 'updateCheckOnStart', 'autoUpdate'],
  },
  {
    title: 'settings.prefGroup.notify',
    keys: ['jobDoneNotify'],
  },
  {
    title: 'settings.prefGroup.advanced',
    keys: ['dragMaxDepth', 'dragMaxFiles', 'rulerMinLen', 'crashLogKeep'],
  },
];

export function sections(T: (key: string) => string): SettingsSection[] {
  return _SECTIONS.map((s) => ({ id: s.id, name: T(s.nameKey), icon: s.icon }));
}

export function prefGroups(): PrefGroup[] {
  return _PREF_GROUPS.map((g2) => ({ title: g2.title, keys: g2.keys.slice() }));
}