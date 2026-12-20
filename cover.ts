import type { CachedMetadata } from 'obsidian';
import type { effectiveCover } from './config';
import { linkOf } from './properties';

export interface Cover {
  src: string;
  /** 仅属性图片占用对应的属性行。正文首图没有属性名，也没有可写入的值。 */
  key?: string;
}

type LocalImage = (path: string) => string | undefined;
const imageName = /\.(?:png|jpe?g|webp|gif|avif|bmp|svg)$/i;

function localImage(value: string, resolve: LocalImage) {
  const path = value.split('#',1)[0].trim();
  if (/^(?:[a-z][\w+.-]*:|[/\\]{2})/i.test(path) || !imageName.test(path)) return;
  return resolve(path);
}

/**
 * Obsidian 只把库内嵌入放入 embeds。网络图只查当前笔记的正文，找到首个可用本地图片
 * 即截断。按索引的区块范围跳过源码，避免把示例里的网址当作实际图片请求。
 */
function firstWebImage(text: string, cache: CachedMetadata, from: number, until?: number) {
  const end = until ?? text.length;
  const first = text.indexOf('![', from);
  if (first < 0 || first >= end) return;
  const sections = cache.sections ?? [];
  let section = 0;
  const token = /\\[^\r\n]|\x60+|%%|<!--|!\[/g;
  // 匹配标准 Markdown 图片，支持尖括号、转义和带一层括号的 URL，以及可选标题。
  // 未转义的下一处左括号结束当前尝试，避免长串未闭合的 ![ 反复回扫整行。
  const image = /(?:\\[^\r\n]|[^\[\]\\\r\n])*\]\([ \t]*(?:<(https?:\/\/[^<>\s]+)>|(https?:\/\/(?:\\[^\r\n]|[^\s()\\]|\([^()\s]*\))+))(?:[ \t]+(?:"[^"\r\n]*"|'[^'\r\n]*'))?[ \t]*\)/iy;
  token.lastIndex = from;
  for (let hit; (hit = token.exec(text)) && hit.index < end;) {
    while (section < sections.length && sections[section].position.end.offset <= hit.index) section++;
    const block = sections[section];
    if (block && block.position.start.offset <= hit.index && /^(?:code|yaml|html|math|comment)$/.test(block.type)) {
      token.lastIndex = block.position.end.offset;
      continue;
    }
    if (hit[0][0] === '\\') continue;
    if (hit[0] !== '![') {
      const close = hit[0] === '<!--' ? '-->' : hit[0];
      const at = text.indexOf(close,token.lastIndex);
      if (at >= 0) token.lastIndex = at + close.length;
      continue;
    }
    image.lastIndex = token.lastIndex;
    const found = image.exec(text);
    if (!found || image.lastIndex > end) continue;
    try {
      const url = new URL((found[1] ?? found[2]).replace(/\\([()])/g,'$1'));
      if (!url.username && !url.password) return url.href;
    } catch { /* URL 不完整时继续寻找下一张图片。 */ }
  }
}

/** 属性始终只引用库内图片。正文首图需显式开启，不扫描库或写入笔记。 */
export function resolveCover(
  options: ReturnType<typeof effectiveCover>, cache: CachedMetadata,
  resolve: LocalImage, source: () => string,
): Cover | undefined {
  if (!options.showCover) return;
  const fm = cache.frontmatter ?? {};
  const keys = Object.keys(fm);
  for (const name of options.coverKeys) {
    const key = keys.find(k => k.toLowerCase() === name.toLowerCase());
    if (!key || typeof fm[key] !== 'string') continue;
    const value = fm[key].trim();
    const src = localImage(linkOf(value)?.target ?? value, resolve);
    if (src) return {key,src};
  }
  if (!options.firstImageAsCover) return;
  const start = cache.frontmatterPosition?.end.offset ?? 0;
  let local: string | undefined, until: number | undefined;
  // embeds 按正文顺序排列，link 已由宿主去掉别名、尺寸并还原相对路径的转义。
  for (const embed of cache.embeds ?? []) {
    if (embed.position.start.offset < start) continue;
    local = localImage(embed.link, resolve);
    if (local) {
      until = embed.position.start.offset;
      break;
    }
  }
  const web = until === start ? undefined : firstWebImage(source(),cache,start,until);
  const src = web ?? local;
  if (src) return {src};
}
