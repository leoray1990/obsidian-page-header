import { App, type CachedMetadata, getFrontMatterInfo, MarkdownView, Notice, parseYaml, Plugin } from 'obsidian';
import { replaceProperty } from './frontmatter';
import { accelerateDates } from './date-refresh';
import { effectiveCover, HeaderSettings, readSettings } from './config';
import { type Cover, resolveCover } from './cover';
import { HeaderSettingsTab } from './settings-tab';
import { HeaderState, PropertiesModal, renderHeader, showNative } from './header';
import { fieldsOf, isPinned } from './properties';
import { chooseLayout } from './rules';

// Obsidian 暂无在原生属性前插入自定义内容的公共入口。把宿主差异限制在这里，
// 找不到可确认的当前笔记属性容器，或用户隐藏了属性时，完全保留原生行为。
function nativeContainer(view: MarkdownView): HTMLElement | null {
  const host = view as MarkdownView & {
    metadataEditor?: {containerEl?: HTMLElement};
    getPropertiesDisplay?: () => string;
  };
  if (host.getPropertiesDisplay && host.getPropertiesDisplay() !== 'visible') return null;
  const preview = view.getMode() === 'preview';
  const selector = preview ? '.markdown-preview-view.show-properties .mod-header > .metadata-container' :
    '.markdown-source-view.is-live-preview.show-properties .cm-sizer > .metadata-container';
  const node = host.metadataEditor?.containerEl ?? view.contentEl.querySelector<HTMLElement>(selector);
  if (!node || !view.contentEl.contains(node) || !node.matches(selector) ||
      node.matches('.mod-error') || node.closest('.markdown-embed,.inline-embed,.internal-embed')) return null;
  return node;
}

// 属性类型表目前仅作为可选的显示提示；接口变动时继续按缓存中的值判断。
function propertyType(app: App, key: string) {
  const manager = (app as App & {
    metadataTypeManager?: {getPropertyInfo?: (key:string)=>{widget?:string}};
  }).metadataTypeManager;
  return manager?.getPropertyInfo?.(key)?.widget;
}

/** 每个 MarkdownView 各自持有挂载点、测量与临时原生状态，分栏不会互相改变布局。 */
class NoteHeader {
  private root?: HTMLElement;
  private state?: HeaderState;
  private modal?: PropertiesModal;
  private readonly structure: MutationObserver;
  private readonly width: ResizeObserver;
  private measured = -1;
  private original = false;
  private stamp = '';
  private resolved?: { path: string; cache: CachedMetadata; cover?: Cover };
  private frame = 0;
  private dirty = false;
  private readonly win: Window & typeof globalThis;
  private readonly restoreDates: () => void;

  constructor(private readonly plugin: PageHeader, readonly view: MarkdownView) {
    this.win = view.contentEl.ownerDocument.defaultView ?? window;
    this.restoreDates = accelerateDates(view, () => plugin.settings.fastDateSwitch);
    this.width = new this.win.ResizeObserver(entries => {
      const entry = entries.find(e => e.target === this.root);
      if (entry && entry.contentRect.width > 0 && this.root?.clientWidth !== this.measured) this.schedule(true,false);
    });
    // 仅在文首节点被替换、移位或切换编辑模式时重查。忽略普通正文输入和自身渲染。
    this.structure = new this.win.MutationObserver(changes => {
      for (const change of changes) {
        const target = change.target as HTMLElement;
        if (change.type === 'attributes') {
          if (target.matches('.markdown-source-view,.markdown-preview-view,.metadata-container,.inline-title')) {
            this.schedule(); return;
          }
        } else if (target.matches('.cm-sizer,.mod-header,.view-content,.markdown-source-view,.markdown-preview-view') ||
                   !this.root?.isConnected && Array.from(change.addedNodes).some(n =>
                     n.nodeType === 1 && ((n as Element).matches('.metadata-container') ||
                       (n as Element).querySelector('.metadata-container')))) {
          this.schedule(); return;
        }
      }
    });
    this.structure.observe(view.contentEl,{subtree:true,childList:true,attributes:true,attributeFilter:['class']});
    this.schedule();
  }

  schedule(force = false, refreshCover = force) {
    if (refreshCover) this.resolved = undefined;
    this.dirty ||= force;
    if (this.frame) return;
    this.frame = this.win.requestAnimationFrame(()=>{
      this.frame = 0;
      try { this.refresh(); }
      catch (error) {
        this.detach();
        console.error('[Page Header] 已恢复原生属性',error);
      }
    });
  }

  private refresh() {
    const file = this.view.file;
    const settings = this.plugin.settings;
    const original = nativeContainer(this.view);
    if (!file || !original) { this.detach(); return; }
    const {layout,rule} = chooseLayout(file.path,settings.defaultLayout,settings.rules);
    if (layout === 'native') { this.detach(); return; }
    const app = this.plugin.app;
    const cache = app.metadataCache.getFileCache(file);
    if (!cache) { this.detach(); return; }
    // 只有索引、路径或设置更新时才重新解析正文首图。窗口缩放、光标移动等复用结果，
    // 封面和属性没有变化的正文编辑也不触发 DOM 重建或再次请求图片。
    if (this.resolved?.cache !== cache || this.resolved.path !== file.path) {
      const cover = resolveCover(effectiveCover(settings,rule),cache,path=>{
        const target = app.metadataCache.getFirstLinkpathDest(path,file.path);
        if (target && /^(png|jpe?g|webp|gif|avif|bmp|svg)$/i.test(target.extension))
          return app.vault.getResourcePath(target);
      },()=>this.view.getViewData());
      this.resolved = {path:file.path,cache,cover};
    }
    const {cover} = this.resolved;
    const fm = cache.frontmatter ?? {};
    if (!cover && !Object.keys(fm).length) { this.detach(); return; }
    const stamp = JSON.stringify([file.path,layout,this.view.getMode(),fm,cover]);
    const positioned = this.root && this.root.nextElementSibling === original;
    if (positioned && this.stamp === stamp && !this.dirty) return;
    if (this.state?.path !== file.path || this.state?.layout !== layout) this.detach();
    // 后台索引刷新时保留草稿，保存时对照磁盘判断同一字段是否发生冲突。
    if (this.stamp !== stamp && !this.modal?.editing) this.modal?.close();
    this.stamp = stamp;
    this.dirty = false;
    const fields = fieldsOf(fm, key=>propertyType(app,key));
    if (!fields.length && !cover) { this.detach(); return; }
    if (!this.root) {
      const root = original.ownerDocument.createElement('div');
      root.className = 'phx-header';
      root.setAttribute('contenteditable','false');
      root.setAttribute('aria-label','页眉');
      root.setAttribute('role','group');
      // 置于 CodeMirror 可编辑区域之外，避免点按按钮导致插入点跳到首行。
      for (const event of ['mousedown','pointerdown','click','dblclick']) {
        root.addEventListener(event,e=>e.stopPropagation());
      }
      this.root = root;
      this.width.observe(root);
    }
    const root = this.root;
    if (root.nextElementSibling !== original) original.before(root);
    const state: HeaderState = {
      app, path:file.path, fields,layout,settings,rule,cover,
      save:async(field,value)=>{
        if (JSON.stringify(field.value) === JSON.stringify(value)) return;
        const checkTarget = () => {
          if (!root.isConnected || this.view.file !== file || file.path !== state.path ||
              app.vault.getFileByPath(state.path) !== file) throw Error('笔记已切换或移动，请重新打开属性。');
        };
        checkTarget();
        await app.vault.process(file, content=>{
          checkTarget();
          // 正文或原生属性仍在编辑器中等待写盘时，不用磁盘内容覆盖未保存的输入。
          for (const {view} of app.workspace.getLeavesOfType('markdown')) {
            if (view instanceof MarkdownView && view.file === file && view.getMode() === 'source' &&
                view.editor.getValue().replace(/\r\n/g,'\n') !== content.replace(/\r\n/g,'\n')) {
              throw Error('笔记还有未同步的改动，请稍后再保存。');
            }
          }
          const {exists,from,to} = getFrontMatterInfo(content);
          if (!exists) throw Error('笔记的属性区已移除，请重新打开笔记。');
          const updated = replaceProperty(content.slice(from,to),field.key,field.value,value,parseYaml);
          return content.slice(0,from)+updated+content.slice(to);
        });
        this.schedule(true);
      },
      pin:key=>this.plugin.pin(key),
      native:()=>{ if (this.view.file?.path === state.path) this.toggleNative(); },
      inspect:(field,preview)=>{
        if (this.view.file?.path !== state.path || !root.isConnected) return;
        this.modal?.close();
        const modal = new PropertiesModal(state,field,preview);
        this.modal = modal;
        modal.setCloseCallback(()=>{ if (this.modal === modal) this.modal = undefined; });
        modal.open();
      },
    };
    this.state = state;
    if (this.original) showNative(root,()=>this.toggleNative());
    else renderHeader(root,state);
    this.measured = root.clientWidth;
  }

  toggleNative() {
    this.original = !this.original;
    this.schedule(true);
  }
  get mounted() { return !!this.root?.isConnected; }
  private detach() {
    this.modal?.close();
    this.width.disconnect();
    this.root?.remove();
    this.root = undefined;
    this.state = undefined;
    this.original = false;
    this.stamp = '';
    this.measured = -1;
  }
  dispose() {
    this.restoreDates();
    this.structure.disconnect();
    if (this.frame) this.win.cancelAnimationFrame(this.frame);
    this.detach();
  }
}

export default class PageHeader extends Plugin {
  settings = readSettings(null);
  private panes = new Map<MarkdownView, NoteHeader>();
  private stopped = false;
  private pending?: number;
  private saving = Promise.resolve();

  async onload() {
    this.settings = readSettings(await this.loadData());
    this.addSettingTab(new HeaderSettingsTab(this,this.settings,()=>this.changed()));
    const {workspace,metadataCache,vault} = this.app;
    this.addCommand({
      id:'toggle-original', name:'切换页眉与原生属性',
      checkCallback:checking=>{
        const view = workspace.getActiveViewOfType(MarkdownView);
        const pane = view && this.panes.get(view);
        if (!pane?.mounted) return false;
        if (!checking) pane.toggleNative();
        return true;
      },
    });
    this.registerEvent(workspace.on('file-open',()=>this.sync()));
    this.registerEvent(workspace.on('layout-change',()=>this.sync()));
    this.registerEvent(workspace.on('active-leaf-change',()=>this.sync()));
    this.registerEvent(workspace.on('window-close',()=>this.sync()));
    this.registerEvent(workspace.on('css-change',()=>this.sync(true)));
    this.registerEvent(vault.on('rename',()=>this.sync(true)));
    this.registerEvent(metadataCache.on('changed',file=>{
      for (const [view,pane] of this.panes) if (view.file === file) pane.schedule(false,true);
    }));
    this.registerEvent(metadataCache.on('deleted',()=>this.sync()));
    workspace.onLayoutReady(()=>this.sync(true));
  }

  /** 不唤醒延迟加载的标签页，不枚举库内的文件。 */
  private sync(force = false) {
    if (this.stopped) return;
    const active = new Set<MarkdownView>();
    for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
      const view = leaf.view;
      if (!(view instanceof MarkdownView)) continue;
      active.add(view);
      if (!this.panes.has(view)) this.panes.set(view,new NoteHeader(this,view));
      else this.panes.get(view)?.schedule(force);
    }
    for (const [view,pane] of this.panes) {
      if (active.has(view)) continue;
      pane.dispose();
      this.panes.delete(view);
    }
  }

  pin(key: string) {
    const list = this.settings.priority;
    this.settings.priority = isPinned(list,key)
      ? list.filter(k=>k.toLowerCase()!==key.toLowerCase()) : [key,...list];
    this.changed();
  }
  private changed() {
    this.sync(true);
    if (this.pending !== undefined) window.clearTimeout(this.pending);
    this.pending = window.setTimeout(()=>this.persist(),250);
  }
  /** 排队保存快照，连续修改优先级时避免旧写入晚于新写入。 */
  private persist() {
    this.pending = undefined;
    const snapshot = readSettings(this.settings);
    this.saving = this.saving.then(()=>this.saveData(snapshot)).catch(error=>{
      console.error('[Page Header] 保存设置失败',error);
      new Notice('页眉设置保存失败，请检查仓库写入权限');
    });
  }
  onunload() {
    this.stopped = true;
    if (this.pending !== undefined) {
      window.clearTimeout(this.pending);
      this.persist();
    }
    for (const pane of this.panes.values()) pane.dispose();
    this.panes.clear();
  }
}
