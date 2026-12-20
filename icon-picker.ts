import { App, ButtonComponent, Setting, SuggestModal, TextComponent, getIconIds, setIcon } from 'obsidian';
import type { HeaderSettings } from './config';

type Mapping = HeaderSettings['iconOverrides'][number];

// 常用属性提供中文关键词。其余图标按当前版本内置的 Lucide ID 搜索。
const keywords = new Map(Object.entries({
  calendar: '日期 日历 创建', clock: '时间 更新 修改', 'calendar-clock': '日期时间',
  'folder-open': '项目 目录 文件夹', 'user-round': '作者 人物', users: '成员 团队',
  'book-open': '阅读 书籍 读书', tag: '标签', 'circle-check': '完成 状态',
  'chart-pie': '进度', star: '收藏 评分 星', heart: '喜欢', link: '链接 来源',
  'map-pin': '地址 地点', pencil: '编辑', notebook: '笔记', 'file-text': '文件 文本',
}));

function nameOf(id: string) {
  return id === 'none' ? '无图标' : id.replace(/^lucide-/, '');
}

function showIcon(el: HTMLElement, id: string) {
  el.empty();
  if (id && id !== 'none') setIcon(el.createSpan({ attr: { 'aria-hidden': 'true' } }), id);
  el.createSpan({ text: id ? nameOf(id) : '选择图标' });
}

/** 只解析宿主提供的图标，不下载图标资源。只为可见候选项生成 SVG。 */
class IconPicker extends SuggestModal<string> {
  private readonly ids: string[];

  constructor(app: App, current: string, private readonly accept: (id: string) => void) {
    super(app);
    this.setPlaceholder('搜索 Lucide 图标，例如「日历」或 calendar');
    this.emptyStateText = '没有匹配项，可尝试英文图标名';
    this.limit = 60;
    const icons = new Set(getIconIds().filter(id => id.startsWith('lucide-')));
    const frequent = [current, ...Array.from(keywords.keys(), key => 'lucide-' + key)];
    this.ids = [...new Set(['none', ...frequent.filter(id => icons.has(id)), ...icons])];
  }

  getSuggestions(input: string) {
    const query = input.trim().toLowerCase().replace(/^lucide-/, '').replace(/\s+/g, '-');
    const matches = this.ids.filter(id => {
      const name = nameOf(id);
      return name.includes(query) || (id === 'none' && query === 'none') || keywords.get(name)?.includes(query);
    });
    const exact = matches.findIndex(id => nameOf(id) === query);
    if (exact > 0) matches.unshift(...matches.splice(exact, 1));
    return matches.slice(0, this.limit);
  }

  renderSuggestion(id: string, el: HTMLElement) {
    el.addClass('phx-icon-option');
    showIcon(el, id);
  }

  onChooseSuggestion(id: string) { this.accept(id); }
}

/** 新增行在名称、图标都有效时写入。编辑时以映射对象定位，删除其他行不影响索引。 */
export function renderIconOverrides(app: App, setting: Setting, items: Mapping[], changed: () => void) {
  setting.setClass('phx-icons');
  const list = setting.settingEl.createDiv('phx-icon-list');
  let draft: HTMLInputElement | undefined;
  let picker: IconPicker | undefined;

  function row(item: Mapping) {
    const entry = list.createDiv('phx-icon-entry');
    const input = new TextComponent(entry).setPlaceholder('属性名，如 updated').setValue(item.key).inputEl;
    input.setAttribute('aria-label', '图标对应的属性名');
    input.spellcheck = false;
    const select = new ButtonComponent(entry).setClass('phx-icon-select');
    const remove = new ButtonComponent(entry).setIcon('trash-2').setClass('clickable-icon');
    const error = entry.createDiv('phx-rule-error');
    error.setAttribute('aria-live', 'polite');
    const refresh = () => {
      showIcon(select.buttonEl, item.icon);
      select.buttonEl.setAttribute('aria-label', '选择图标 ' + item.key);
      remove.buttonEl.setAttribute('aria-label', '删除图标配置 ' + item.key);
    };
    const validate = () => {
      const key = input.value.trim();
      const duplicate = items.some(other => other !== item && other.key.toLowerCase() === key.toLowerCase());
      const message = !key ? '请填写属性名' : duplicate ? '这个属性已有图标配置' : '';
      input.setAttribute('aria-invalid', String(!!message));
      error.setText(message);
      return message ? '' : key;
    };
    input.addEventListener('input', validate);
    input.addEventListener('change', () => {
      const key = validate();
      if (key && item.icon && item.key !== key) {
        item.key = key;
        refresh();
        changed();
      }
    });
    select.onClick(() => {
      if (!validate()) { input.focus(); return; }
      picker = new IconPicker(app, item.icon, icon => {
        const key = validate();
        if (!key || !entry.isConnected) return;
        if (!item.icon) {
          items.push(item);
          draft = undefined;
        }
        item.key = key;
        item.icon = icon;
        refresh();
        changed();
      });
      picker.open();
    });
    remove.onClick(() => {
      const index = items.indexOf(item);
      if (index >= 0) {
        items.splice(index, 1);
        changed();
      } else draft = undefined;
      entry.remove();
    });
    refresh();
    return input;
  }

  items.forEach(row);
  setting.addButton(button => button.setButtonText('添加图标').onClick(() => {
    draft ??= row({key: '', icon: ''});
    draft.focus();
  }));
  return () => picker?.close();
}
