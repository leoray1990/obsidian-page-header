import { isMap, isScalar, isSeq, parseDocument, type Scalar } from 'yaml';

const unsafe = '无法安全修改该属性，请在源码模式检查 YAML 格式、锚点或注释。';
const conflict = '此属性已被修改或移除。请先复制草稿，重新打开属性后再编辑。';
type Parse = (source: string) => unknown;

function read(source: string, parse: Parse) {
  try {
    const value = parse(source);
    if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string,unknown>;
  } catch { /* 不在报错中输出 YAML 或笔记内容。 */ }
  throw Error(unsafe);
}

function primitive(value: unknown) {
  return value === null || typeof value === 'string' || typeof value === 'boolean'
    || (typeof value === 'number' && Number.isFinite(value));
}

/** 原位替换值，保留键名、冒号、换行和行尾注释。空节点可能完全没有留空格。 */
function splice(source: string, start: number, end: number, value: string) {
  while (end > start && /[\r\n]/.test(source[end-1])) end--;
  const before = source[start-1] === ':' ? ' ' : '';
  const after = source[end] === '#' ? ' ' : '';
  return source.slice(0,start) + before + value + after + source.slice(end);
}

function scalar(source: string, node: Scalar, next: unknown) {
  if (!node.range || node.anchor || node.tag) throw Error(unsafe);
  const [start,end] = node.range;
  let value = JSON.stringify(next);
  // 块标量的首行注释在节点范围内，改为带转义的双引号字符串时保留它。
  if (node.type === 'BLOCK_LITERAL' || node.type === 'BLOCK_FOLDED') {
    value += source.slice(start,end).split(/\r?\n/,1)[0].match(/[ \t]+#.*$/)?.[0] ?? '';
  }
  return splice(source,start,end,value);
}

/** 仅传入 --- 之间的原始文本。用宿主的解析结果校验语义，用 YAML 节点定位字符范围。
 * 保存时重新比对该键的快照，允许正文及其他属性被并发更新，不覆盖同一属性的新值。
 */
export function replaceProperty(source: string, key: string, expected: unknown, next: unknown, parse: Parse) {
  const before = read(source,parse);
  if (!Object.prototype.hasOwnProperty.call(before,key) ||
      JSON.stringify(before[key]) !== JSON.stringify(expected)) throw Error(conflict);
  for (const v of [expected,next]) {
    if (!(Array.isArray(v) ? v.every(primitive) : primitive(v))) throw Error(unsafe);
  }
  if (JSON.stringify(expected) === JSON.stringify(next)) return source;
  const doc = parseDocument(source,{schema:'failsafe',prettyErrors:false});
  if (doc.errors.length || !isMap(doc.contents)) throw Error(unsafe);
  const node = doc.contents.items.find(p=>isScalar(p.key) && p.key.value === key)?.value;
  let result = source;
  if (isScalar(node)) {
    result = scalar(source,node,next);
  } else if (isSeq(node) && node.range && !node.anchor && !node.tag && Array.isArray(next) &&
      Array.isArray(expected) && node.items.length === expected.length) {
    const items = node.items.map(item=>{
      if (!isScalar(item) || item.anchor || item.tag) throw Error(unsafe);
      return item;
    });
    if (items.length === next.length) {
      // 从后往前替换，其他列表项的位置、注释和引号保持不变。
      for (let i = items.length-1; i >= 0; i--) {
        if (next[i] !== expected[i]) result = scalar(result,items[i],next[i]);
      }
    } else {
      const [start,end] = node.range;
      // 流式列表的尾注可能在 ] 内或外。仅当待替换范围内含注释时阻止改写。
      const internalComment = node.comment && (!node.flow || source.slice(start,end).includes('#'));
      if (items.some(item=>item.comment || item.commentBefore) || internalComment) {
        throw Error('此列表含有注释。请在源码模式增删列表项，以保留注释。');
      }
      const indent = source.slice(source.lastIndexOf('\n',start-1)+1,start);
      const newline = source.includes('\r\n') ? '\r\n' : '\n';
      let value = JSON.stringify(next);
      if (!node.flow) {
        if (!/^ *$/.test(indent)) throw Error(unsafe);
        value = next.length ? next.map(v=>'- '+JSON.stringify(v)).join(newline+indent)
          : (indent ? '[]' : '  []');
      }
      result = splice(source,start,end,value);
    }
  } else throw Error(unsafe);
  const after = read(result,parse);
  if (JSON.stringify(after) !== JSON.stringify({...before,[key]:next})) throw Error(unsafe);
  return result;
}
