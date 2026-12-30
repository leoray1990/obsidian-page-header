import {
  AbstractInputSuggest, App, ButtonComponent, DropdownComponent, Plugin, PluginSettingTab,
  Setting, SettingDefinitionItem, TextComponent, ToggleComponent,
} from 'obsidian';
import { effectiveCover, effectivePriority, type HeaderSettings } from './config';
import { renderIconOverrides } from './icon-picker';
import { chooseLayout, ruleError, type Layout, type LayoutRule, type RuleKind } from './rules';

const layouts: Record<Layout, string> = {
  compact: '一行摘要', card: '分栏资料卡', native: '保留原生属性',
};
const switches = { inherit:'跟随全局', on:'开启', off:'关闭' };
const imageHint = '没有可用的属性封面时，使用正文第一张图片。开启后也会加载正文中的网络图片。';
const kinds: Record<RuleKind, string> = {
  folder: '目录', filename: '文件名', regex: '正则表达式',
};
const examples: Record<RuleKind, string> = {
  folder: '读书/文学', filename: '周报-*.md', regex: '^\\d{4}-\\d{2}-\\d{2}$',
};
const hints: Record<RuleKind, string> = {
  folder: '从库根目录开始，包含所有子目录。输入 / 匹配整个库。',
  filename: '匹配完整文件名，可省略 .md。* 代表任意长度，? 代表一个字符。',
  regex: '匹配去掉 .md 的文件名。直接输入表达式，两端不用加斜杠。',
};
function readKeys(value: string) {
  const keys = value.split(/[,，]/).map(item => item.trim()).filter(Boolean);
  return effectivePriority(keys, null);
}

/** 只在输入时从当前库的目录索引取候选项，允许手动填写尚未创建的目录。 */
class FolderSuggest extends AbstractInputSuggest<string> {
  constructor(app: App, input: HTMLInputElement, private readonly accept: (path: string) => void) {
    super(app, input);
  }

  protected getSuggestions(query: string): string[] {
    const part = query.trim().replace(/\\/g, '/').replace(/^\/+/, '').normalize().toLowerCase();
    const matches: string[] = [];
    for (const folder of this.app.vault.getAllFolders()) {
      if (folder.path.normalize().toLowerCase().includes(part)) matches.push(folder.path);
      if (matches.length === 40) break;
    }
    return matches;
  }

  renderSuggestion(path: string, el: HTMLElement) {
    el.setText(path);
  }

  selectSuggestion(path: string) {
    this.setValue(path);
    this.accept(path);
    this.close();
  }
}

export class HeaderSettingsTab extends PluginSettingTab {
  constructor(plugin: Plugin, private readonly options: HeaderSettings, private readonly changed: () => void) {
    super(plugin.app, plugin);
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    const opts = this.options;
    // 设置定义也会在搜索索引阶段创建。等到实际打开时再读取当前笔记。
    let preview: (() => void) | undefined;
    const refreshRules: (() => void)[] = [];
    const commit = () => {
      preview?.();
      this.changed();
    };
    return [
      {
        type: 'group', heading: '布局', cls: 'phx-settings',
        items: [
          {
            name: '默认布局',
            desc: '没有规则匹配时使用。选择保留原生属性，可只为指定笔记开启页眉。',
            render: setting => {
              setting.addDropdown(drop => {
                drop.selectEl.setAttribute('aria-label', '默认布局');
                drop.addOptions(layouts).setValue(opts.defaultLayout).onChange(value => {
                  opts.defaultLayout = value as Layout;
                  refreshRules.forEach(update => update());
                  commit();
                });
              });
            },
          },
          {
            name: '切换规则',
            desc: '从上到下使用第一条匹配的规则，忽略大小写。停用或无效的规则会被跳过。',
            aliases: ['目录', '文件名', '正则表达式'],
            render: setting => this.renderRules(setting, commit, refreshRules),
          },
          {
            name: '路径试算',
            desc: '输入笔记路径查看匹配结果。',
            render: setting => {
              const file = this.app.workspace.getActiveFile();
              setting.setClass('phx-wide').addText(text => {
                const input = text.inputEl;
                input.setAttribute('aria-label', '试算笔记路径');
                input.spellcheck = false;
                setting.descEl.setAttribute('aria-live', 'polite');
                text.setPlaceholder('读书/文学/看不见的城市.md').setValue(file?.extension === 'md' ? file.path : '');
                preview = () => {
                  const path = input.value.trim();
                  if (!path || /[\\/]$/.test(path)) {
                    setting.setDesc('请输入包含文件名的库内路径。');
                    return;
                  }
                  const { rule, layout } = chooseLayout(path, opts.defaultLayout, opts.rules);
                  const source = rule ? `命中第 ${opts.rules.indexOf(rule) + 1} 条规则（${kinds[rule.kind]}）` : '使用默认布局';
                  const priority = effectivePriority(opts.priority, rule);
                  const order = priority.length ? '优先显示 ' + priority.join(' → ') : '使用默认顺序';
                  const cover = effectiveCover(opts, rule);
                  const sources = [...cover.coverKeys, ...(cover.firstImageAsCover ? ['正文首图'] : [])];
                  const summary = cover.showCover && sources.length ? '封面按 ' + sources.join(' → ') + ' 查找' : '不显示封面';
                  setting.setDesc([`${source} · ${layouts[layout]}`, ...(layout === 'native' ? [] : [order, summary])].join('。'));
                };
                text.onChange(preview);
                preview();
              });
              return () => { preview = undefined; };
            },
          },
        ],
      },
      {
        type: 'group', heading: '性能', cls: 'phx-settings',
        items: [{
          name: '加速含日期属性的笔记切换',
          desc: '切换笔记时，集中更新日期和时间控件。若属性显示异常，关闭后从下次切换起恢复原生处理。',
          render: setting => {
            setting.addToggle(toggle => toggle.setValue(opts.fastDateSwitch).onChange(value => {
              opts.fastDateSwitch = value;
              this.changed();
            }));
          },
        }],
      },
      {
        type: 'group', heading: '显示内容', cls: 'phx-settings',
        items: [
          {
            name: '优先显示的属性',
            desc: '全库共用，按顺序填写，用逗号分隔。规则中的优先属性排在前面，图钉修改全局顺序。',
            render: setting => this.keyList(setting, 'priority', 'status, progress, tags', commit),
          },
          {
            name: '资料卡最多显示',
            render: setting => {
              setting.addDropdown(drop => {
                drop.selectEl.setAttribute('aria-label', '资料卡最多显示的属性数');
                for (let n = 2; n <= 10; n++) drop.addOption(String(n), `${n} 项`);
                drop.setValue(String(opts.cardLimit)).onChange(value => {
                  opts.cardLimit = Number(value);
                  this.changed();
                });
              });
            },
          },
          {
            name: '显示封面',
            render: setting => {
              setting.addToggle(toggle => toggle.setTooltip('显示封面').setValue(opts.showCover).onChange(value => {
                opts.showCover = value;
                refreshRules.forEach(update => update());
                this.refreshDomState();
                commit();
              }));
            },
          },
          {
            name: '封面属性名',
            desc: '按查找顺序填写，用逗号分隔。',
            visible: () => opts.showCover,
            render: setting => this.keyList(setting, 'coverKeys', 'cover, 封面', commit),
          },
          {
            name: '使用正文首图作为封面',
            desc: imageHint,
            aliases: ['第一张图片', '封面'],
            visible: () => opts.showCover,
            render: setting => {
              setting.addToggle(toggle => toggle.setTooltip('使用正文首图作为封面')
                .setValue(opts.firstImageAsCover).onChange(value => {
                  opts.firstImageAsCover = value;
                  commit();
                }));
            },
          },
        ],
      },
      {
        type: 'group', heading: '一行摘要', cls: 'phx-settings',
        items: [
          {
            name: '属性名称',
            desc: '自动模式按类型省略名称。选择隐藏并关闭图标，即可只看属性值。',
            render: setting => {
              setting.addDropdown(drop => {
                drop.selectEl.setAttribute('aria-label', '一行摘要属性名称');
                drop.addOptions({ auto: '自动', show: '显示', hide: '隐藏' })
                  .setValue(opts.compactLabels).onChange(value => {
                    opts.compactLabels = value as HeaderSettings['compactLabels'];
                    this.changed();
                  });
              });
            },
          },
          {
            name: '显示属性图标',
            desc: '关闭后保留已选的图标配置。',
            render: setting => {
              setting.addToggle(toggle => toggle.setTooltip('显示属性图标').setValue(opts.compactIcons).onChange(value => {
                opts.compactIcons = value;
                this.refreshDomState();
                this.changed();
              }));
            },
          },
          {
            name: '按属性名设置图标',
            desc: '填写笔记中的属性名，从内置 Lucide 图标库选择图标。可选「无图标」，删除配置可恢复默认。',
            aliases: ['Lucide', '自定义图标'],
            visible: () => opts.compactIcons,
            render: setting => renderIconOverrides(this.app, setting, opts.iconOverrides, this.changed),
          },
        ],
      },
    ];
  }

  private keyList(setting: Setting, key: 'priority' | 'coverKeys', placeholder: string, commit = this.changed) {
    if (key === 'priority') setting.setClass('phx-global-priority');
    setting.setClass('phx-wide').addText(text => {
      text.inputEl.setAttribute('aria-label', key === 'priority' ? '优先显示的属性' : '封面属性名');
      text.inputEl.spellcheck = false;
      text.setPlaceholder(placeholder).setValue(this.options[key].join(', ')).onChange(value => {
        this.options[key] = readKeys(value);
        commit();
      });
    });
  }

  /** 首图可能触发网络图片加载，规则单独开启时也明确告知。 */
  private coverOptions(row: HTMLElement, name: string, rule: LayoutRule, commit: () => void) {
    const panel = row.createEl('details', {cls:'phx-rule-cover'});
    const summary = panel.createEl('summary');
    const option = (label: string) => {
      const el = panel.createEl('label', {cls:'phx-rule-option'});
      el.createSpan({text:label});
      return el;
    };
    const toggle = (label: string, key: 'showCover' | 'firstImageAsCover') => {
      const el = option(label);
      const value = rule[key];
      const select = new DropdownComponent(el).addOptions(switches)
        .setValue(value === undefined ? 'inherit' : value ? 'on' : 'off');
      select.selectEl.setAttribute('aria-label', name + label);
      select.onChange(next => {
        rule[key] = next === 'inherit' ? undefined : next === 'on';
        update();
        commit();
      });
      return el;
    };
    toggle('显示封面', 'showCover');
    const keys = option('封面属性名');
    const input = new TextComponent(keys).setPlaceholder('留空沿用全局，多个用逗号分隔')
      .setValue((rule.coverKeys ?? []).join(', ')).onChange(value => {
        const names = readKeys(value);
        rule.coverKeys = names.length ? names : undefined;
        update();
        commit();
      });
    input.inputEl.setAttribute('aria-label', name + '封面属性名');
    input.inputEl.spellcheck = false;
    const first = toggle('正文首图', 'firstImageAsCover');
    const hint = panel.createDiv({cls:'phx-rule-hint', text:imageHint});
    const update = () => {
      const inherited = rule.showCover === undefined && !rule.coverKeys?.length && rule.firstImageAsCover === undefined;
      summary.setText(inherited ? '封面 · 跟随全局' : '封面 · 自定义');
      keys.hidden = first.hidden = hint.hidden = !effectiveCover(this.options,rule).showCover;
    };
    return (native: boolean) => { panel.hidden = native; update(); };
  }

  /** 普通输入仅更新校验和试算。增删、换序或改变类型时才重建规则区域，保留其他输入框状态。 */
  private renderRules(setting: Setting, commit: () => void, refreshRules: (() => void)[]) {
    const rules = this.options.rules;
    setting.setClass('phx-rules');
    const list = setting.settingEl.createDiv('phx-rule-list');
    const suggesters: FolderSuggest[] = [];
    const close = () => {
      refreshRules.length = 0;
      suggesters.splice(0).forEach(s => s.close());
    };
    const render = (focus?: LayoutRule) => {
      close();
      list.empty();
      rules.forEach((rule, index) => {
        const name = `规则 ${index + 1}`;
        const row = list.createDiv('phx-rule');
        const head = row.createDiv('phx-rule-head');
        head.createSpan({ text: name });
        new ToggleComponent(head).setTooltip('启用' + name).setValue(rule.enabled).onChange(enabled => {
          rule.enabled = enabled;
          commit();
        });
        const action = (icon: string, label: string, disabled: boolean, run: () => void) => {
          const button = new ButtonComponent(head).setIcon(icon).setClass('clickable-icon')
            .setTooltip(label + name).setDisabled(disabled).onClick(run);
          button.buttonEl.setAttribute('aria-label', label + name);
        };
        const move = (to: number) => {
          rules.splice(index, 1);
          rules.splice(to, 0, rule);
          commit();
          render(rule);
        };
        action('arrow-up', '上移', index === 0, () => move(index - 1));
        action('arrow-down', '下移', index === rules.length - 1, () => move(index + 1));
        action('trash-2', '删除', false, () => {
          rules.splice(index, 1);
          commit();
          render();
        });
        const fields = row.createDiv('phx-rule-fields');
        const type = new DropdownComponent(fields).addOptions(kinds).setValue(rule.kind);
        type.selectEl.setAttribute('aria-label', name + '匹配方式');
        type.onChange(kind => {
          rule.kind = kind as RuleKind;
          commit();
          render(rule);
        });
        const pattern = new TextComponent(fields).setValue(rule.pattern).setPlaceholder(examples[rule.kind]);
        const input = pattern.inputEl;
        input.setAttribute('aria-label', name + '匹配内容');
        input.spellcheck = false;
        const layout = new DropdownComponent(fields).addOptions({inherit:'跟随全局',...layouts})
          .setValue(rule.layout ?? 'inherit');
        layout.selectEl.setAttribute('aria-label', name + '布局');
        layout.onChange(value => {
          rule.layout = value === 'inherit' ? undefined : value as Layout;
          update();
          commit();
        });
        const hint = row.createDiv({ cls: 'phx-rule-hint', text: hints[rule.kind] });
        const error = row.createDiv('phx-rule-error');
        error.setAttribute('aria-live', 'polite');
        hint.id = `phx-hint-${index}`;
        error.id = `phx-error-${index}`;
        input.setAttribute('aria-describedby', `${hint.id} ${error.id}`);
        const validate = () => {
          const message = ruleError(rule);
          error.setText(message);
          input.setAttribute('aria-invalid', String(Boolean(message)));
        };
        const apply = (value: string) => {
          if (rule.pattern === value) return;
          rule.pattern = value;
          validate();
          commit();
        };
        pattern.onChange(apply);
        validate();
        const priorityRow = row.createEl('label', {cls:'phx-rule-option'});
        priorityRow.createSpan({text:'优先属性'});
        const priority = new TextComponent(priorityRow)
          .setPlaceholder('留空沿用全局，多个用逗号分隔')
          .setValue((rule.priority ?? []).join(', '))
          .onChange(value => {
            rule.priority = readKeys(value);
            commit();
          });
        priority.inputEl.setAttribute('aria-label', name + '优先属性');
        priority.inputEl.spellcheck = false;
        const updateCover = this.coverOptions(row, name, rule, commit);
        const update = () => {
          priorityRow.hidden = (rule.layout ?? this.options.defaultLayout) === 'native';
          updateCover(priorityRow.hidden);
        };
        refreshRules.push(update);
        update();
        if (rule.kind === 'folder') suggesters.push(new FolderSuggest(this.app, input, apply));
        if (rule === focus) input.focus();
      });
    };
    setting.addButton(button => button.setButtonText('添加规则').onClick(() => {
      const rule: LayoutRule = {
        id: crypto.getRandomValues(new Uint32Array(3)).join('-'), enabled: true, kind: 'folder', pattern: '',
      };
      rules.push(rule);
      commit();
      render(rule);
    }));
    render();
    return close;
  }
}
