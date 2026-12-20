import { App, Modal, Notice, parseLinktext, setIcon } from 'obsidian';
import type { HeaderSettings } from './config';
import type { Cover } from './cover';
import { blank, compactStyle, Field, isPinned, kindLabels, linkOf, ordered, plain, shortText, spansRow } from './properties';
import type { LayoutRule } from './rules';
import { renderEditor } from './editor';

export interface HeaderState {
  app: App;
  path: string;
  layout: 'compact' | 'card';
  fields: Field[];
  settings: HeaderSettings;
  rule: LayoutRule | null;
  cover?: Cover;
  save: (field: Field, value: unknown) => Promise<void>;
  pin: (key: string) => void;
  native: () => void;
  inspect: (field?: Field, previewImage?: boolean) => void;
}

/** 所有用户文本都通过 textContent 创建，不将属性值作为 HTML 或选择器。 */
function button(parent: HTMLElement, cls: string, label: string, run: () => void) {
  const el = parent.createEl('button', { cls: 'phx-btn ' + cls, attr: {type:'button', 'aria-label':label} });
  el.addEventListener('click', ev => {
    ev.stopPropagation();
    ev.preventDefault();
    run();
  });
  return el;
}
function icon(parent: HTMLElement, name: string) {
  setIcon(parent.createSpan({cls:'phx-icon', attr:{'aria-hidden':'true'}}), name);
}
function caption(parent: HTMLElement, f: Field) {
  const el = parent.createSpan('phx-label');
  icon(el, f.icon);
  el.createSpan({cls:'phx-cut', text:f.label});
}

function paintValue(parent: HTMLElement, f: Field, count: number, wide = false, compact = false) {
  const el = parent.createSpan('phx-value');
  const v = f.value;
  if (f.empty) {
    el.createSpan({cls:'phx-dim', text:Array.isArray(v) ? '空列表' : '未填写'});
  } else if (f.role === 'status') {
    el.createSpan({cls:'phx-status phx-cut', text:plain(v)});
  } else if (f.role === 'progress') {
    const bar = el.createEl('progress', {attr:{max:'100', 'aria-hidden':'true'}});
    bar.value = Number(v);
    el.createSpan({cls:'phx-percent', text: v + '%'});
  } else if (Array.isArray(v) || f.kind === 'tags') {
    const list = Array.isArray(v) ? (compact ? v.filter(item=>!blank(item)) : v) : [v];
    for (const item of list.slice(0,count)) {
      const tag = f.kind === 'tags';
      const text = tag ? '#' + plain(item).replace(/^#/,'') : shortText(item);
      el.createSpan({cls:'phx-cut ' + (tag ? 'phx-tag' : 'phx-pill'), text});
    }
    if (list.length > count) el.createSpan({cls:'phx-rest',text:'+' + (list.length-count)});
  } else {
    if (!compact && typeof v === 'boolean') icon(el, v ? 'square-check' : 'square');
    const text = el.createSpan({cls:wide ? 'phx-lines' : 'phx-cut', text:shortText(v, f.kind)});
    if (linkOf(v)) text.addClass('phx-link');
  }
}

function coverImage(parent: HTMLElement, cover: Cover, failed?: () => void) {
  const img = parent.createEl('img',{attr:{alt:cover.key ? '封面' : '正文首图'}});
  img.referrerPolicy = 'no-referrer';
  img.decoding = 'async';
  if (failed) img.onerror = failed;
  img.src = cover.src;
  return img;
}

function chip(parent: HTMLElement, f: Field, state: HeaderState, style: 'compact'|'card'|'row', count: number) {
  // Obsidian 自动把 aria-label 作为悬浮提示，不再叠加浏览器的 title 气泡。
  const sample = Array.isArray(f.value) ? f.value.length+' 项' : shortText(f.value,f.kind);
  const title = f.label + ' · ' + (sample.length > 84 ? sample.slice(0,84)+'…' : sample || '未填写');
  const item = button(parent,'phx-'+style,title,()=>state.inspect(f));
  item.dataset.phxKey = f.key;
  const wide = style === 'card' && spansRow(f);
  if (wide) item.addClass('phx-wide-value');
  if (style === 'compact') {
    const display = compactStyle(f,state.settings);
    if (display.icon) icon(item,display.icon);
    if (display.showLabel) item.createSpan({cls:'phx-brief phx-cut',text:f.label});
  } else caption(item,f);
  paintValue(item,f,count,wide,style==='compact');
  return item;
}

/** 只在容器宽度或属性实际改变时重排。每次先批量添加候选项，再按测量宽度决定保留项。 */
export function renderHeader(root: HTMLElement, state: HeaderState, skipCover = false) {
  const {layout,fields,settings} = state;
  root.replaceChildren();
  root.dataset.layout = layout;
  root.removeClass('phx-native','phx-book','phx-with-title','phx-empty');
  const width = root.clientWidth;
  const title = root.previousElementSibling;
  const hasTitle = title?.matches('.inline-title') && title.clientHeight >= 22;
  if (layout === 'card' && hasTitle && width > 235) root.addClass('phx-with-title');
  const cover = skipCover || width < 245 ? undefined : state.cover;
  if (cover) {
    const field = cover.key ? fields.find(f=>f.key === cover.key) : undefined;
    const el = button(root,'phx-cover',field ? '查看封面' : '查看正文首图',()=>state.inspect(field,!field));
    coverImage(el,cover,()=>{
      if (root.isConnected && root.contains(el)) renderHeader(root,state,true);
    });
    if (layout === 'compact' && hasTitle && width > 265)
      root.addClass('phx-book');
  }
  // 没有属性的笔记仅显示正文封面，不生成空属性列表或虚构的封面属性。
  if (!fields.length) {
    if (!cover) {
      root.removeAttribute('data-layout');
      root.removeClass('phx-with-title');
    }
    return;
  }
  const queue = ordered(fields,settings,cover?.key,state.rule);
  const main = root.createDiv(layout === 'compact' ? 'phx-ribbon' : 'phx-grid');
  const more = button(root,'phx-more','查看全部 '+fields.length+' 项属性',()=>state.inspect());
  const text = more.createSpan({text:'另 '+fields.length+' 项'});
  icon(more,'chevron-down');
  // 单行余数只统计有值的字段。完整清单仍可访问空字段以补录。
  const maximum = layout === 'compact' ? queue.length : fields.length - (cover?.key ? 1 : 0);
  let shown = 0;
  if (layout === 'compact') {
    const candidates = queue.slice(0,16).map(f=>chip(main,f,state,'compact',width<480?1:2));
    const gap = parseFloat(main.ownerDocument.defaultView!.getComputedStyle(main).columnGap) || 0;
    const widths = candidates.map(el=>el.getBoundingClientRect().width);
    let available = main.clientWidth;
    candidates.forEach((el,i)=>{
      const cost = widths[i] + (shown ? gap : 0);
      if (cost <= available || (!shown && available > 44)) {
        available -= cost;
        shown++;
      } else el.remove();
    });
  } else {
    const limit = Math.min(settings.cardLimit, width < 510 ? 4 : settings.cardLimit);
    const visible = queue.slice(0,limit);
    // 通栏字段最后排，避免长摘要在短字段之间造成大量空白。
    visible.sort((a,b)=>Number(spansRow(a))-Number(spansRow(b)));
    for (const f of visible) chip(main,f,state,'card',width<530?1:2);
    shown = visible.length;
  }
  if (!shown && !cover) root.addClass('phx-empty');
  else root.removeClass('phx-empty');
  text.setText(maximum > shown ? '另 '+(maximum-shown)+' 项' : width < 320 ? '全部' : '全部属性');
}

/** 快速回到原生编辑器。保留原生容器和折叠状态，切换布局不写入笔记。 */
export function showNative(root: HTMLElement, restore: () => void) {
  root.replaceChildren();
  root.className = 'phx-header phx-native';
  root.removeAttribute('data-layout');
  const back = button(root,'phx-back','返回页眉',restore);
  icon(back,'arrow-left');
  back.createSpan({text:'返回页眉'});
}

export class PropertiesModal extends Modal {
  private scroll = 0;
  editing = false;

  constructor(private readonly state: HeaderState, private selected?: Field, private previewImage = false) {
    super(state.app);
    this.modalEl.addClass('phx-modal');
  }
  onOpen() {
    if (this.previewImage && this.state.cover) {
      this.setTitle('正文首图');
      coverImage(this.contentEl,this.state.cover,()=>this.contentEl.setText('图片加载失败')).addClass('phx-preview');
    } else if (this.selected) this.detail(this.selected);
    else this.list();
  }
  private pin(parent: HTMLElement, field: Field) {
    const pinned = () => isPinned(this.state.settings.priority,field.key);
    const b = button(parent,'phx-pin','优先显示',()=>{
      this.state.pin(field.key);
      update();
    });
    const update = () => {
      b.empty();
      b.setAttribute('aria-pressed',String(pinned()));
      const title = (pinned()?'取消优先显示':'全库优先显示')+' · '+field.key;
      b.setAttribute('aria-label',title);
      icon(b,pinned()?'pin-off':'pin');
    };
    update();
  }
  private list() {
    this.setTitle('全部属性 · '+this.state.fields.length);
    this.contentEl.empty();
    const tools = this.contentEl.createDiv('phx-tools');
    tools.createSpan({text:this.state.rule?.priority?.length ? '图钉设为全库优先，排在规则之后' : '图钉设为全库优先',cls:'phx-dim'});
    button(tools,'phx-edit','显示原生属性',()=>{
      this.close();
      this.state.native();
    }).setText('显示原生属性');
    const list = this.contentEl.createDiv('phx-list');
    const select = (f?: Field)=>{
      if (!f) return;
      this.scroll = list.scrollTop;
      this.detail(f);
    };
    const state = {...this.state,inspect:select};
    for (const f of state.fields) {
      const entry = list.createDiv('phx-entry');
      chip(entry,f,state,'row',1);
      this.pin(entry,f);
    }
    list.scrollTop = this.scroll;
  }
  private detail(f: Field) {
    this.editing = false;
    this.setTitle(f.label);
    this.contentEl.empty();
    const tools = this.contentEl.createDiv('phx-tools');
    const back = button(tools,'phx-back','返回全部属性',()=>this.list());
    icon(back,'arrow-left');
    back.createSpan({text:'全部属性'});
    const actions = tools.createDiv('phx-actions');
    const structured = f.kind === 'object' ||
      (Array.isArray(f.value) && f.value.some(item=>item !== null && typeof item === 'object'));
    if (!structured) {
      const edit = button(actions,'phx-edit-value','编辑'+f.label,()=>this.edit(f));
      icon(edit,'pencil');
      edit.createSpan({text:'编辑'});
    }
    this.pin(actions,f);
    const body = this.contentEl.createDiv('phx-detail');
    body.createDiv({cls:'phx-raw',text:f.key+' · '+kindLabels[f.kind]});
    if (structured) body.createDiv({cls:'phx-dim',text:'嵌套数据请在源码模式编辑。'});
    const cover = this.state.cover;
    if (cover?.key === f.key) coverImage(body,cover).addClass('phx-picture');
    if (f.empty) {
      body.createSpan({cls:'phx-dim',text:Array.isArray(f.value)?'空列表':'未填写'});
    } else {
      const list = Array.isArray(f.value) ? f.value : [f.value];
      for (const item of list) {
        const link = linkOf(item);
        const raw = plain(item);
        if (link) {
          const row = body.createDiv('phx-link-row');
          if (link.external) {
            row.createEl('a',{text:raw,attr:{href:link.target,rel:'noopener noreferrer',target:'_blank'}});
          } else {
            const target = parseLinktext(link.target).path;
            // 对不存在的双链仅展示原值，不通过 openLinkText 意外创建新笔记。
            const exists = () => !target || this.app.metadataCache.getFirstLinkpathDest(target,this.state.path);
            if (exists()) {
              const go = button(row,'phx-jump','打开 '+link.target,()=>{
                if (!exists()) { new Notice('目标文件不存在'); return; }
                this.close();
                void this.app.workspace.openLinkText(link.target,this.state.path);
              });
              go.setText(link.title === link.target ? link.title : link.title+'（'+link.target+'）');
            } else row.setText(raw);
          }
        } else if (f.kind === 'tags') {
          body.createSpan({cls:'phx-tag',text:'#'+raw.replace(/^#/,'')});
        } else {
          const text = typeof item === 'boolean' ? shortText(item)+'（'+raw+'）' : raw;
          body.createDiv({cls:'phx-full',text});
        }
      }
    }
    (actions.querySelector<HTMLButtonElement>('.phx-edit-value') ?? back).focus({preventScroll:true});
  }
  private edit(f: Field) {
    this.editing = true;
    this.contentEl.empty();
    this.setTitle('编辑'+f.label);
    this.contentEl.createDiv({cls:'phx-raw',text:f.key+' · '+kindLabels[f.kind]});
    const snapshot = {...f,value:Array.isArray(f.value) ? f.value.slice() : f.value};
    renderEditor(this.contentEl,snapshot,async value=>{
      await this.state.save(snapshot,value);
      this.close();
    },()=>this.detail(f));
  }
  onClose() { this.contentEl.empty(); }
}
