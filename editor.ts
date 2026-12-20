import { setIcon } from 'obsidian';
import { Field, kindLabels, plain } from './properties';
import { DraftItem, ItemKind, itemKind, listValue, scalarValue, timeInput } from './values';

type Input = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
type Editor = { read: () => unknown; clear: () => void };

function action(parent: HTMLElement, cls: string, label: string, run: () => void) {
  const button = parent.createEl('button', {cls, text: label, attr: {type: 'button'}});
  button.addEventListener('click', run);
  return button;
}

function boolInput(parent: HTMLElement, raw: string) {
  const select = parent.createEl('select', {cls:'dropdown phx-input'});
  for (const [value, text] of [['','未填写'],['true','已勾选'],['false','未勾选']]) {
    select.createEl('option', {text, attr:{value}});
  }
  select.value = raw;
  return select;
}

function singleEditor(parent: HTMLElement, field: Field): Editor {
  const {kind, value} = field;
  const raw = plain(value);
  let input: Input;
  let nativeTime = false;
  if (kind === 'text') {
    input = parent.createEl('textarea', {cls:'phx-input', attr:{rows: '4', placeholder:'输入文本、网址或 [[笔记]]'}});
    input.value = raw;
  } else if (kind === 'checkbox') {
    input = boolInput(parent, raw);
  } else {
    const dateTime = timeInput(value);
    nativeTime = kind === 'datetime' && dateTime.native;
    input = parent.createEl('input', {cls:'phx-input'});
    input.type = kind === 'date' ? 'date' : nativeTime ? 'datetime-local' : 'text';
    input.step = dateTime.raw.includes('.') ? '0.001' : '1';
    input.value = nativeTime ? dateTime.raw : raw;
    if (!input.value && raw) {
      // 不让浏览器清除无法用原生日期控件表示的旧值。
      input.type = 'text';
      input.value = raw;
      nativeTime = false;
    }
    if (kind === 'number') input.inputMode = 'decimal';
    if (nativeTime && dateTime.zone) {
      parent.createDiv({cls:'phx-dim', text:'保留原时区 ' + dateTime.zone + '，按原时区填写时间。'});
    }
  }
  input.setAttribute('aria-label', field.label);
  const initial = input.value;
  return {
    read() {
      if (!input.validity.valid) throw Error('请填写完整、有效的' + kindLabels[kind] + '。');
      // 保留未变化的日期格式、原始换行及空值类型。
      if (input.value === initial) return value;
      return scalarValue(kind, input.value, value, nativeTime);
    },
    clear() { input.value = ''; }
  };
}

function multipleEditor(parent: HTMLElement, field: Field): Editor {
  const tags = field.kind === 'tags';
  const old = field.value;
  const values = Array.isArray(old) ? old : field.empty ? [] : [old];
  const label = tags ? '标签' : '列表项';
  parent.createDiv({cls:'phx-dim', text: tags ? '每行一个标签，支持 # 和层级标签。' : '每行一项，可输入 [[笔记|别名]]。'});
  const items = parent.createDiv('phx-items');
  const rows = new Map<HTMLElement, () => DraftItem>();
  let removed = false;
  function add(original?: unknown) {
    const row = items.createDiv('phx-item');
    let kind: ItemKind = tags ? 'text' : itemKind(original);
    let input: Input;
    function mount(raw: string) {
      if (kind === 'checkbox') {
        input = boolInput(row, raw);
      } else {
        if (raw.includes('\n')) input = row.createEl('textarea', {cls:'phx-input', attr:{rows:'2'}});
        else input = row.createEl('input', {cls:'phx-input', type:'text'});
        input.value = raw;
        input.placeholder = tags ? '读书/文学' : kind === 'number' ? '输入数字' : '输入文本或双链';
        if (kind === 'number') input.inputMode = 'decimal';
      }
      input.setAttribute('aria-label',label);
    }
    if (!tags) {
      const type = row.createEl('select', {cls:'dropdown phx-item-type', attr:{'aria-label':'列表项类型'}});
      for (const key of ['text','number','checkbox'] as const) {
        type.createEl('option',{text:kindLabels[key],attr:{value:key}});
      }
      type.value = kind;
      type.addEventListener('change', () => {
        const previous = input.value;
        input.remove();
        kind = type.value as ItemKind;
        mount(previous);
        row.insertBefore(input, remove);
        input.focus();
      });
    }
    mount(plain(original));
    const remove = action(row, 'clickable-icon phx-remove', '', () => {
      if (original !== undefined) removed = true;
      rows.delete(row);
      row.remove();
      addButton.focus();
    });
    remove.setAttribute('aria-label', '移除' + label);
    setIcon(remove, 'x');
    rows.set(row, () => ({kind, raw: input.value, original}));
    return input!;
  }
  const addButton = action(parent, 'phx-add', '添加' + label, () => add().focus());
  for (const value of values) add(value);
  if (!values.length) add();
  return {
    read() {
      const draft = Array.from(rows.values(), get => get());
      // 空属性可能是 null，旧版标签也可能是单个字符串。直接保存时避免隐式转换。
      if (!removed && draft.every(({original, kind, raw}) =>
        kind === itemKind(original) && raw === plain(original))) return old;
      return listValue(draft, tags);
    },
    clear() { removed = true; rows.clear(); items.empty(); add(); }
  };
}

/** 草稿始终留在弹窗内。清空、取消和按 Esc 都不会触发写入。 */
export function renderEditor(
  parent: HTMLElement, field: Field, save: (value: unknown) => Promise<void>, cancel: () => void,
): void {
  const root = parent.createDiv('phx-editor');
  const inputs = root.createDiv('phx-draft');
  const editor = field.kind === 'list' || field.kind === 'tags'
    ? multipleEditor(inputs, field) : singleEditor(inputs, field);
  const error = root.createDiv({cls:'phx-error', attr:{role:'alert'}});
  const actions = root.createDiv('phx-actions');
  const focus = () => inputs.querySelector<Input>('.phx-input')?.focus();
  action(actions, 'phx-clear', '清空', () => { error.empty(); editor.clear(); focus(); });
  action(actions, 'phx-cancel', '取消', cancel);
  const confirm = action(actions, 'mod-cta phx-save', '保存', submit);
  async function submit() {
    if (confirm.disabled) return;
    error.empty();
    try {
      const value = editor.read();
      confirm.disabled = true;
      root.inert = true;
      confirm.setText('保存中…');
      await save(value);
    } catch (e) {
      error.setText(e instanceof Error ? e.message : '保存失败，修改仍在。请稍后重试。');
    } finally {
      root.inert = false;
      confirm.disabled = false;
      confirm.setText('保存');
    }
  }
  root.addEventListener('keydown', event => {
    if (!event.isComposing && event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      event.stopPropagation();
      void submit();
    }
  });
  focus();
}
