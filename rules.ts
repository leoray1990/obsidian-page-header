export type Layout = 'compact' | 'card' | 'native';
export type RuleKind = 'folder' | 'filename' | 'regex';

export interface LayoutRule {
  id: string;
  enabled: boolean;
  kind: RuleKind;
  pattern: string;
  /** 未指定时，允许只调整优先级或封面，布局随全局设置变化。 */
  layout?: Layout;
  /** 命中时排在全库设置之前，未填写时继承全局顺序。 */
  priority?: string[];
  showCover?: boolean;
  coverKeys?: string[];
  firstImageAsCover?: boolean;
}

type Match = (folder: string, basename: string) => boolean;
type Compiled = Match | string; // 无效规则返回可直接在设置页显示的原因。

// 设置页可以原地编辑规则。只缓存匹配逻辑，不缓存启用状态、优先级或输出布局。
const cache = new WeakMap<LayoutRule, { kind: RuleKind; pattern: string; result: Compiled }>();

function normalizePath(path: string): string {
  return path.normalize('NFC').replace(/[\\/]+/g, '/').replace(/^\/|\/$/g, '');
}

/** 只回退到最近一个星号，不将连续通配符翻译成可能大量回溯的正则。 */
function filenameMatcher(pattern: string): Match {
  const mask = Array.from(pattern.toLowerCase());
  return (_, basename) => {
    // 按 Unicode 码点匹配，单个 ? 也可匹配一个 emoji。
    const text = Array.from(basename.toLowerCase());
    let i = 0, j = 0, star = -1, retry = 0;
    while (i < text.length) {
      if (mask[j] === '*') {
        star = j++;
        retry = i;
      } else if (mask[j] === '?' || mask[j] === text[i]) {
        i++;
        j++;
      } else if (star >= 0) {
        j = star + 1;
        i = ++retry;
      } else {
        return false;
      }
    }
    while (mask[j] === '*') j++;
    return j === mask.length;
  };
}

/**
 * 正则在界面线程同步执行。防止常见的嵌套重复和重复分支造成长时间回溯。
 * 这里只作保守检查，不是完整的正则复杂度分析。字符集、转义及固定次数不计入。
 */
function repeatedChoice(source: string): boolean {
  // 也保留普通字符，否则 (周报|月报)-.+ 中的 + 会被错误地归给前面的分组。
  const tokens = source.match(/\\.|\[(?:\\.|[^\]\\])*\]|\(\?(?:[:=!]|<[=!]|<[^>]+>)|\{\d+(?:,\d*)?\}|[\s\S]/gu) ?? [];
  const repeats = (token: string) => token === '+' || token === '*' || /^\{\d+,/.test(token);
  const choices: boolean[] = [false];
  for (let i = 0; i < tokens.length; i++) {
    const symbol = tokens[i][0];
    if (symbol === '(') {
      choices.push(false);
    } else if (symbol === ')') {
      if (!choices.pop()) continue;
      if (repeats(tokens[i + 1] ?? '')) return true;
      choices[choices.length - 1] = true;
    } else if (symbol === '|' || symbol === '?' || repeats(tokens[i])) {
      choices[choices.length - 1] = true;
    }
  }
  return false;
}

function compile(kind: RuleKind, pattern: string): Compiled {
  const raw = pattern.trim().normalize('NFC');
  if (!raw) return '请填写匹配规则';

  if (kind === 'folder') {
    // 保留目录分隔边界，例如“项目”可命中“项目/资料”，不能命中“项目归档”。
    if (raw === '/') return () => true;
    const prefix = normalizePath(raw).toLowerCase();
    if (!prefix || prefix.split('/').some(part => part === '.' || part === '..')) {
      return '请填写相对库根目录的路径';
    }
    return folder => folder === prefix || folder.startsWith(prefix + '/');
  }

  if (kind === 'filename') {
    const mask = raw.replace(/\.md$/i, '');
    if (!mask || /[\\/]/.test(mask)) return '请填写文件名或通配符，不要包含目录';
    return filenameMatcher(mask);
  }

  if (kind === 'regex') {
    if (/^\/.*\/[a-z]*$/i.test(raw)) return '请直接输入正则表达式，去掉两端的斜杠和标记';
    try {
      const re = new RegExp(raw, 'iu');
      if (repeatedChoice(raw)) return '请避免在重复分组内嵌套可变次数或多选分支';
      return (_, basename) => re.test(basename);
    } catch {
      return '正则表达式格式有误';
    }
  }
  return '未知的规则类型';
}

function matcher(rule: LayoutRule): Compiled {
  if (!rule || typeof rule.pattern !== 'string') return '请填写匹配规则';
  if (rule.layout !== undefined && rule.layout !== 'compact' && rule.layout !== 'card' && rule.layout !== 'native') {
    return '请选择有效的布局';
  }
  const { kind, pattern } = rule;
  const cached = cache.get(rule);
  if (cached && cached.kind === kind && cached.pattern === pattern) return cached.result;
  const result = compile(kind, pattern);
  cache.set(rule, { kind, pattern, result });
  return result;
}

/** 校验与运行使用同一份编译结果，禁用的规则仍可在编辑时得到提示。 */
export function ruleError(rule: LayoutRule): string {
  const result = matcher(rule);
  return typeof result === 'string' ? result : '';
}

/** 按列表顺序返回第一条命中的规则，原生布局也会终止匹配。 */
export function chooseLayout(
  path: string, fallback: Layout, rules: LayoutRule[],
): { layout: Layout; rule: LayoutRule | null } {
  const normalized = normalizePath(path);
  const split = normalized.lastIndexOf('/');
  const folder = split < 0 ? '' : normalized.slice(0, split).toLowerCase();
  const basename = normalized.slice(split + 1).replace(/\.md$/i, '');
  if (basename) {
    for (const rule of rules) {
      if (rule?.enabled !== true) continue;
      const match = matcher(rule);
      if (typeof match === 'function' && match(folder, basename)) return { layout: rule.layout ?? fallback, rule };
    }
  }
  return { layout: fallback, rule: null };
}
