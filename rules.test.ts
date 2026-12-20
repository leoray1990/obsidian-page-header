import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chooseLayout, ruleError } from './rules';
import type { Layout, LayoutRule, RuleKind } from './rules';

function rule(kind: RuleKind, pattern: string, layout: Layout = 'card'): LayoutRule {
  return { id: kind + pattern, kind, pattern, enabled: true, layout };
}

function matches(r: LayoutRule, path: string): boolean {
  return chooseLayout(path, 'compact', [r]).rule === r;
}

test('目录从库根开始递归，只匹配完整目录段', () => {
  const r = rule('folder', ' /Books/读书/ ');
  assert.ok(matches(r, 'books/读书/阅读.md'));
  assert.ok(matches(r, '\\BOOKS\\读书\\2026\\阅读.md'));
  assert.ok(matches(r, 'Books//读书/2026/12/阅读.md'));
  assert.ok(!matches(r, 'Books/读书摘录/阅读.md'));
  assert.ok(!matches(r, 'Books/读书.md'));
  assert.ok(!matches(r, 'Archive/Books/读书/阅读.md'));
  assert.ok(matches(rule('folder', '/'), '首页.md'));
  assert.ok(matches(rule('folder', '/'), '目录/首页.md'));
  assert.ok(!matches(rule('folder', '/'), ''));
  assert.ok(matches(rule('folder', 'Café'), 'cafe\u0301/菜单.md'));
});

test('文件名匹配完整 basename，支持末尾扩展名、中文、多点及正则特殊字符', () => {
  const r = rule('filename', '周报[2026].v1(+).MD');
  assert.ok(matches(r, '周报/周报[2026].V1(+).md'));
  assert.ok(!matches(r, '旧周报[2026].V1(+).md'));
  assert.ok(!matches(r, '周报[2026].V1(+)草稿.md'));
  assert.ok(!matches(rule('filename', '周报'), '周报/正文.md'));
  assert.ok(matches(rule('filename', 'A.B'), 'a.b.md'));
  assert.ok(matches(rule('filename', '*.md'), '日记.MD'));
});

test('通配符支持零长度、连续星号、回退及 Unicode 码点', () => {
  const r = rule('filename', '读书**-?-*摘要');
  assert.ok(matches(r, '读书-📕-摘要.md'));
  assert.ok(matches(r, '读书摘录-东-附录-日记摘要.md'));
  assert.ok(!matches(r, '读书--摘要.md'));
  assert.ok(!matches(r, '读书-📕📕-摘要.md'));
  assert.ok(matches(rule('filename', '*a?c*bc'), 'aacbaacbdabc.md'));
  assert.ok(!matches(rule('filename', '*a'.repeat(30) + 'b'), 'a'.repeat(200) + '.md'));
});

test('正则按无扩展名的 basename 搜索，忽略大小写并支持全名锚点', () => {
  const r = rule('regex', '^daily-\\d{4}-\\d{2}-\\d{2}$');
  assert.equal(ruleError(r), '');
  assert.ok(matches(r, '日记/Daily-2026-12-16.md'));
  assert.ok(!matches(r, '日记/old-Daily-2026-12-16.md'));
  assert.ok(!matches(rule('regex', '\\.md$'), '附件/照片.md'));
  assert.ok(!matches(rule('regex', '照片'), '照片/附件.md'));
  assert.ok(matches(rule('regex', '周报|月报'), '2026年周报-49.md'));
  assert.ok(matches(rule('regex', '^(周报|月报)-.+$'), '团队/周报-49.md'));
  assert.ok(matches(rule('regex', '^.+[+*]$'), '进度+.md'));
  assert.ok(matches(rule('regex', '^(?:\\d{2}-)+.$'), '26-12-📌.md'));
});

test('无效规则提示并跳过，不会因为输入为空而命中全部笔记', () => {
  const invalid = [
    rule('folder', '   '), rule('folder', '../归档'), rule('folder', '读书/./在读'),
    rule('filename', ''), rule('filename', '日记/2026*.md'), rule('filename', '.md'),
    rule('regex', '  '), rule('regex', '['), rule('regex', '/weekly/i'),
    rule('regex', '^(a+)+$'), rule('regex', '((a|aa)b)*$'), rule('regex', '(.*){2,}$'),
    rule('folder', '/', 'other' as Layout), rule('other' as RuleKind, '.*'),
  ];
  for (const r of invalid) assert.ok(ruleError(r), r.pattern);
  const fallback = rule('filename', '文*');
  assert.equal(chooseLayout('文档.md', 'native', [...invalid, fallback]).rule, fallback);
  assert.deepEqual(chooseLayout('文档.md', 'compact', invalid), { layout: 'compact', rule: null });
});

test('按启用顺序优先命中，原生布局可排除子目录，未匹配时回退', () => {
  const folder = rule('folder', '项目');
  const excluded = rule('folder', '项目/归档', 'native');
  const path = '项目/归档/地图.md';
  assert.deepEqual(chooseLayout(path, 'compact', [excluded, folder]), { layout: 'native', rule: excluded });
  assert.equal(chooseLayout(path, 'compact', [folder, excluded]).rule, folder);
  excluded.enabled = false;
  assert.equal(chooseLayout(path, 'compact', [excluded, folder]).rule, folder);
  assert.deepEqual(chooseLayout(path, 'card', []), { layout: 'card', rule: null });
});

test('原地更新规则时立即重新匹配，切换路径或重复调用结果稳定', () => {
  const r = rule('regex', '^纪要');
  const path = '会议/纪要01.md';
  assert.ok(matches(r, path));
  assert.ok(matches(r, path));
  assert.ok(!matches(r, '会议/目录.md'));
  r.kind = 'filename';
  assert.ok(!matches(r, path));
  r.pattern = '纪要*';
  assert.ok(matches(r, path));
  r.layout = 'native';
  assert.equal(chooseLayout(path, 'card', [r]).layout, 'native');
  r.pattern = '';
  assert.ok(ruleError(r));
  assert.ok(!matches(r, path));
});
