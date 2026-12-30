/** 只适配单个已挂载的 MarkdownView，不改全局原型。不同版本的宿主
 * 可能没有这些内部入口，缺失时保留原来的属性加载流程。 */
type Host = {
  file: object | null;
  loadFrontmatter?: (source: string) => unknown;
  metadataEditor?: {propertyListEl?: HTMLElement};
};

export function accelerateDates(view: Host, enabled: () => boolean) {
  const original = view.loadFrontmatter;
  const descriptor = Object.getOwnPropertyDescriptor(view, 'loadFrontmatter');
  if (typeof original !== 'function' || original.constructor.name === 'AsyncFunction' ||
      (descriptor && !descriptor.writable) || (!descriptor && !Object.isExtensible(view))) return () => {};
  let current = view.file;
  let active = true;

  function refresh(this: Host, source: string) {
    const file = this.file;
    const switched = file && file !== current;
    current = file;
    if (!active || !switched || !enabled()) return original!.call(this, source);
    const list = this.metadataEditor?.propertyListEl;
    const parent = list?.parentNode;
    if (!list?.isConnected || !parent || list.contains(list.ownerDocument.activeElement) ||
        !list.querySelector('.date-input-segment')) return original!.call(this, source);

    // 重用已显示的日期输入框时，逐个设置年月日和时分秒片段会触发重复布局。
    // 在同一同步调用里更新原节点并放回原位，不复制属性值，不替换编辑器。
    const next = list.nextSibling;
    parent.removeChild(list);
    try {
      return original!.call(this, source);
    } finally {
      if (!list.parentNode && this.metadataEditor?.propertyListEl === list)
        parent.insertBefore(list, next?.parentNode === parent ? next : null);
    }
  }

  try {
    view.loadFrontmatter = refresh;
  } catch {
    return () => {};
  }
  return () => {
    active = false;
    // 其他插件如已在外层接管，不覆盖其包装。
    if (view.loadFrontmatter !== refresh) return;
    if (descriptor) Object.defineProperty(view, 'loadFrontmatter', descriptor);
    else delete view.loadFrontmatter;
  };
}
