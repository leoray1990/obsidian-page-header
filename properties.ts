import { effectivePriority, type HeaderSettings } from './config';
import type { LayoutRule } from './rules';

export type Kind = 'text' | 'list' | 'number' | 'checkbox' | 'date' | 'datetime' | 'tags' | 'object';
export interface Field {
  key: string;
  label: string;
  kind: Kind;
  value: unknown;
  empty: boolean;
  icon: string;
  role: 'status' | 'progress' | 'normal';
}

export const kindLabels: Record<Kind, string> = {
  text: '文本', list: '列表', number: '数字', checkbox: '复选框', date: '日期',
  datetime: '日期与时间', tags: '标签', object: '结构化数据',
};

const labels = new Map(Object.entries({
  status: '状态', author: '作者', progress: '进度', tags: '标签', date: '日期', title: '标题',
  favorite: '收藏', updated: '更新时间', created: '创建时间', related: '关联笔记', aliases: '别名',
  cover: '封面', url: '来源', source: '来源', description: '摘要', members: '成员', published: '发布',
  budget: '预算', delta: '偏差', visits: '访问量', location: '地点', reviewer: '复核人',
  keywords: '关键词', cssclasses: '样式类', category: '分类', type: '类型', rating: '评分', due: '截止日期',
}));
const icons: Record<Kind, string> = {
  text: 'text', list: 'list', number: 'hash', checkbox: 'square-check', date: 'calendar',
  datetime: 'clock', tags: 'tags', object: 'braces',
};
const specialIcons = new Map(Object.entries({
  author:'user-round', 作者:'user-round', favorite:'star', 收藏:'star', related:'link',
  关联笔记:'link', members:'users', 成员:'users', location:'map-pin', 地点:'map-pin',
}));
const widgets = new Map<string, Kind>([
  ['multitext','list'], ['tags','tags'], ['number','number'], ['checkbox','checkbox'],
  ['date','date'], ['datetime','datetime'], ['text','text'],
]);

export function plain(value: unknown): string {
  if (value == null) return '';
  if (typeof value !== 'object') return String(value);
  try { return JSON.stringify(value, null, 2) ?? ''; }
  catch { return '请在源码模式查看'; }
}

/** 双链只解析目标和别名，保留子路径。只将明确的 HTTP(S) 文本作为外链。 */
export function linkOf(value: unknown) {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  const match = /^!?\[\[([^\]\n]+)\]\]$/u.exec(raw);
  if (match) {
    const [target, ...rest] = match[1].split('|');
    return target.trim() ? {external: false, target: target.trim(), title: rest.join('|').trim() || target.trim()} : null;
  }
  if (/^https?:\/\/\S+$/i.test(raw)) {
    try { const dest = new URL(raw); return {external: true, target: raw, title: dest.host}; }
    catch { /* 网址不完整时按普通文本处理。 */ }
  }
  return null;
}

function detect(key: string, value: unknown, widget?: string): Kind {
  if (key === 'tags') return 'tags';
  if (Array.isArray(value)) return 'list';
  if (typeof value === 'boolean') return 'checkbox';
  if (typeof value === 'number') return 'number';
  if (value && typeof value === 'object') return 'object';
  // 优先使用实际分配的日期类型。没有类型信息时也保留原始时区和日期，不经 Date 转换。
  const assigned = widgets.get(widget ?? '');
  if (assigned) return assigned;
  if (typeof value === 'string' && /^\d{4}-\d\d-\d\d(?:[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)?)?$/.test(value)) {
    return value.length === 10 ? 'date' : 'datetime';
  }
  return 'text';
}

export function fieldsOf(frontmatter: Record<string, unknown>, widget?: (key: string) => string | undefined): Field[] {
  const result: Field[] = [];
  for (const [key, value] of Object.entries(frontmatter)) {
    // 老版本缓存将源码范围放入 position，用户自建的同名普通属性仍需展示。
    if (key === 'position' && value && typeof value === 'object' && 'start' in value && 'end' in value) continue;
    const id = key.toLowerCase();
    const kind = detect(id, value, widget?.(key));
    const empty = blank(value) || (Array.isArray(value) && value.every(blank));
    const status = /^(status|状态)$/.test(id) && typeof value === 'string';
    const progress = /^(progress|进度|阅读进度)$/.test(id) && typeof value === 'number' && value >= 0 && value <= 100;
    const icon = status ? 'circle-dot' : progress ? 'chart-pie' : specialIcons.get(id) ??
      (linkOf(value) ? 'link' : icons[kind]);
    result.push({key, label: labels.get(id) ?? key, kind, value, empty, icon,
      role: status ? 'status' : progress ? 'progress' : 'normal'});
  }
  return result;
}

/** 不把数字 0、布尔 false 或文本 "0" 当作未填写。 */
export function blank(value: unknown): boolean {
  return value == null || (typeof value === 'string' && !value.trim());
}

/** 旧版按类型隐去部分字段名。名称与图标分别控制，允许单独关闭某一属性的图标。 */
export function compactStyle(f: Field, settings: HeaderSettings) {
  const autoLabel = f.role === 'normal' && !['tags','date','datetime'].includes(f.kind)
    && !['user-round','users','link'].includes(f.icon);
  const showLabel = settings.compactLabels === 'show' || (settings.compactLabels === 'auto' && autoLabel);
  const override = settings.iconOverrides.find(e=>e.key.trim().toLowerCase() === f.key.toLowerCase())?.icon;
  const normal = f.role !== 'normal' || f.kind === 'tags' ? '' :
    typeof f.value === 'boolean' ? (f.value ? 'square-check' : 'square') : f.icon;
  const icon = !settings.compactIcons || override === 'none' ? '' : override || normal;
  return {showLabel,icon};
}

export function isPinned(priority: string[], key: string): boolean {
  return priority.some(name => name.toLowerCase() === key.toLowerCase());
}

/** 图钉优先，其次为常用属性。其余键保留文档原序，不重排或写入 frontmatter。 */
export function ordered(fields: Field[], settings: HeaderSettings, coverKey?: string, rule: LayoutRule | null = null): Field[] {
  const defaults = ['status','状态','progress','进度','阅读进度','url','source','来源','author','作者',
    'tags','date','日期','members','成员','description','摘要','favorite','收藏','updated','created'];
  const rank = new Map<string, number>();
  const priority = effectivePriority(settings.priority, rule);
  const layout = rule?.layout ?? settings.defaultLayout;
  [...priority, ...defaults].forEach(key => {
    const id = key.toLowerCase();
    if (!rank.has(id)) rank.set(id, rank.size);
  });
  const weight = (f: Field) => rank.get(f.key.toLowerCase()) ?? rank.size;
  return fields.filter(f => f.key !== coverKey && (!f.empty || (layout === 'card' && isPinned(priority, f.key))))
    .sort((a, b) => weight(a) - weight(b));
}

export function spansRow(f: Field): boolean {
  return f.kind === 'text' && typeof f.value === 'string' && !linkOf(f.value) &&
    (f.value.length > 46 || /[\r\n]/.test(f.value));
}

/** 长网址收敛为域名，长文本和日期只在摘要处格式化。详情始终使用原始值。 */
export function shortText(value: unknown, kind?: Kind): string {
  if (kind === 'object') return '查看结构';
  if (typeof value === 'boolean') return value ? '已勾选' : '未勾选';
  const text = plain(value);
  if ((kind === 'date' || kind === 'datetime') && /^\d{4}-\d\d-\d\d/.test(text)) {
    return text.slice(0,10).replace(/-/g,'.') + (text.length >= 16 ? ' ' + text.slice(11,16) : '');
  }
  return linkOf(text)?.title ?? text;
}
