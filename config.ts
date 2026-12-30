import type { Layout, LayoutRule } from './rules';

export interface HeaderSettings {
  defaultLayout: Layout;
  rules: LayoutRule[];
  priority: string[];
  compactLabels: 'auto' | 'show' | 'hide';
  compactIcons: boolean;
  fastDateSwitch: boolean;
  iconOverrides: {key:string;icon:string}[];
  showCover: boolean;
  coverKeys: string[];
  firstImageAsCover: boolean;
  cardLimit: number;
}

const validLayout = (v: unknown): v is Layout => v === 'card' || v === 'compact' || v === 'native';
function keys(value: unknown, fallback: string[]): string[] {
  if (!Array.isArray(value)) return fallback;
  return Array.from(new Set(value.filter((v): v is string => typeof v === 'string').map(v => v.trim()).filter(Boolean)));
}

/** 第一条命中规则的字段优先，全局字段继续补位。去重时保留优先级更高的原始写法。 */
export function effectivePriority(global: string[], rule: LayoutRule | null): string[] {
  const result = new Map<string,string>();
  for (const entry of [...(rule?.priority ?? []), ...global]) {
    const key = entry.trim();
    const id = key.toLowerCase();
    if (id && !result.has(id)) result.set(id,key);
  }
  return [...result.values()];
}

/** 规则只覆盖已填写的项。显式关闭不同于留空，保留开关关闭前的属性顺序。 */
export function effectiveCover(global: HeaderSettings, rule: LayoutRule | null) {
  return {
    showCover: rule?.showCover ?? global.showCover,
    coverKeys: rule?.coverKeys?.length ? rule.coverKeys : global.coverKeys,
    firstImageAsCover: rule?.firstImageAsCover ?? global.firstImageAsCover,
  };
}

/** 只接收可识别的选项。未完成的规则仍保留在列表中，留给设置页提示和修正。 */
export function readSettings(raw: unknown): HeaderSettings {
  const data = (raw && typeof raw === 'object' ? raw : {}) as Partial<HeaderSettings>;
  const rules: LayoutRule[] = [];
  const ids = new Set<string>();
  if (Array.isArray(data.rules)) {
    for (const r of data.rules) {
      if (!r || typeof r.pattern !== 'string' || (r.layout !== undefined && !validLayout(r.layout)) ||
          !['folder', 'filename', 'regex'].includes(r.kind)) continue;
      let id = typeof r.id === 'string' && r.id ? r.id : 'rule-' + rules.length;
      while (ids.has(id)) id += '-new';
      ids.add(id);
      const coverKeys = keys(r.coverKeys,[]);
      rules.push({id, pattern:r.pattern, kind:r.kind, layout:r.layout, enabled:r.enabled === true,
        priority:keys(r.priority,[]),
        showCover:typeof r.showCover === 'boolean' ? r.showCover : undefined,
        coverKeys:coverKeys.length ? coverKeys : undefined,
        firstImageAsCover:typeof r.firstImageAsCover === 'boolean' ? r.firstImageAsCover : undefined});
    }
  }
  const iconOverrides: HeaderSettings['iconOverrides'] = [];
  if (Array.isArray(data.iconOverrides)) {
    for (const entry of data.iconOverrides) {
      if (typeof entry?.key === 'string' && typeof entry.icon === 'string' && entry.key.trim() && entry.icon.trim()) {
        iconOverrides.push({key:entry.key.trim(),icon:entry.icon.trim()});
      }
    }
  }
  return {
    rules,
    defaultLayout: validLayout(data.defaultLayout) ? data.defaultLayout : 'compact',
    priority: keys(data.priority, []),
    compactLabels: data.compactLabels === 'hide' || data.compactLabels === 'show' ? data.compactLabels : 'auto',
    compactIcons: data.compactIcons !== false,
    fastDateSwitch: data.fastDateSwitch !== false,
    iconOverrides,
    showCover: data.showCover !== false,
    coverKeys: keys(data.coverKeys, ['cover', '封面', 'image']),
    firstImageAsCover: data.firstImageAsCover === true,
    cardLimit: Number.isFinite(data.cardLimit) ? Math.min(10, Math.max(2, Math.round(data.cardLimit!))) : 6,
  };
}
