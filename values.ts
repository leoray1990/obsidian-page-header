import type { Kind } from './properties';

export type ItemKind = 'text' | 'number' | 'checkbox';
export interface DraftItem {
  kind: ItemKind;
  raw: string;
  original?: unknown;
}

/** 浮点数转换前后按十进制比较，允许 001.20、1e-3 等等价写法，拒绝静默舍入。 */
function decimalKey(raw: string): string {
  const [mantissa, power] = raw.toLowerCase().split('e');
  const [whole, fraction = ''] = mantissa.replace(/^[-+]/, '').split('.');
  const digits = (whole + fraction).replace(/^0+/, '');
  if (!digits) return '0';
  const significant = digits.replace(/0+$/, '');
  return significant + 'e' + (Number(power || 0) - fraction.length + digits.length - significant.length);
}

function parseNumber(raw: string): number {
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(raw)) {
    throw Error('请输入有效数字，如 0、-2.5 或 1.2e3。');
  }
  const number = Number(raw);
  if (!Number.isFinite(number) || decimalKey(String(number)) !== decimalKey(raw)) {
    throw Error('数字超出可保存的精度或范围，请缩短数字或使用文本属性。');
  }
  return number;
}

/** 直接校验日历值，避免 Date 在夏令时、闰日或跨时区时改写用户输入。 */
function checkDate(raw: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) throw Error('请输入完整日期，如 2026-12-16。');
  const [y, m, d] = raw.split('-').map(Number);
  const leap = !(y % 4) && (!!(y % 100) || !(y % 400));
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (!y || !days[m-1] || d < 1 || d > days[m-1]) throw Error('请检查日期是否存在。');
}

const datetime = /^(\d{4}-\d{2}-\d{2})([T ])((?:[01]\d|2[0-3]):[0-5]\d)(:[0-5]\d(?:\.\d+)?)?(Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)?$/;

/** datetime-local 只接收无时区、本地表示的日期时间，原有偏移单独保留。 */
export function timeInput(value: unknown) {
  const text = String(value ?? '');
  const parts = datetime.exec(text);
  if (!parts) return {raw: text, zone: '', native: !text};
  const [,date,,time,seconds = '',zone = ''] = parts;
  // 浏览器通常最多保留毫秒，更细精度直接交给文本框。
  if (seconds.length > 7) return {raw: text, zone: '', native: false};
  return {raw: date+'T'+time+seconds, zone, native: true};
}

export function scalarValue(kind: Kind, raw: string, original?: unknown, nativeTime = false): unknown {
  const text = raw.trim();
  if (!text) return null;
  switch (kind) {
    case 'text': return raw;
    case 'number': return parseNumber(text);
    case 'checkbox':
      if (text === 'true' || text === 'false') return text === 'true';
      throw Error('请选择勾选状态。');
    case 'date':
      checkDate(text);
      return text;
    case 'datetime': {
      const parts = datetime.exec(text);
      if (!parts) throw Error('请输入有效日期和时间，如 2026-12-16T09:30:00。');
      const [,date,,time,seconds = ''] = parts;
      checkDate(date);
      if (!nativeTime) return text;
      const prior = datetime.exec(String(original ?? ''));
      // 浏览器会主动省略值为零的秒和小数末尾的零。保留原来的格式和时区。
      const same = (v?: string) => Number((v || ':00').slice(1));
      const sec = prior && same(prior[4]) === same(seconds) ? prior[4] ?? '' : seconds || ':00';
      return date + (prior?.[2] || 'T') + time + sec + (prior?.[5] ?? '');
    }
    default: throw Error('请使用源码模式修改此属性。');
  }
}

export function itemKind(value: unknown): ItemKind {
  return typeof value === 'number' ? 'number' : typeof value === 'boolean' ? 'checkbox' : 'text';
}

/** 数字、布尔类型跟随对应的行，删除前面的行不会改变剩余元素的类型。 */
export function listValue(rows: DraftItem[], tags: boolean): unknown[] {
  const items: unknown[] = [];
  const seen = new Set<string>();
  rows.forEach(({raw, original, kind}, index) => {
    try {
      const value = raw.trim();
      if (!value && original === undefined) return; // 新增后尚未输入的空行
      if (original !== null && typeof original === 'object') throw Error('嵌套值请在源码模式修改。');
      if (tags) {
        const tag = value.replace(/^#/, '');
        if (!/^[\p{L}\p{M}\p{N}\p{S}\u200c\u200d_/-]+$/u.test(tag) || /^\p{N}+$/u.test(tag) ||
            tag.split('/').some(segment => !segment)) {
          throw Error('每行填写一个标签，如「读书/文学」。请检查空格、标点和纯数字。');
        }
        const key = tag.normalize('NFC').toLowerCase();
        if (seen.has(key)) throw Error('标签重复，请删除重复项。');
        seen.add(key);
        items.push(tag);
      } else if (kind === itemKind(original) && raw === String(original ?? '')) {
        items.push(original);
      } else {
        if (!value) throw Error('请输入内容或移除此项。');
        items.push(scalarValue(kind, raw));
      }
    } catch (error) {
      throw Error('第 ' + (index + 1) + ' 项：' + (error instanceof Error ? error.message : '内容无效。'));
    }
  });
  return items;
}
