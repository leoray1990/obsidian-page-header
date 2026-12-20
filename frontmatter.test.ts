import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parse } from 'yaml';
import { replaceProperty } from './frontmatter';

function change(src:string, key:string, before:unknown, after:unknown) {
  const result = replaceProperty(src,key,before,after,parse);
  assert.deepEqual(parse(result),{...parse(src),[key]:after});
  return result;
}

test('只改目标值，保留注释、原有换行、其他键的引号和特殊文本',()=>{
  const src = '# 注释\r\n"项目: 名": 旧 # 尾注\r\n其它: \'0123\'\r\n';
  const text='[[项目|别名]] # 内容\n---\n新键: 值"\\';
  assert.equal(change(src,'项目: 名','旧',text), src.replace('旧',JSON.stringify(text)));
  assert.equal(change(src,'项目: 名','旧','旧'), src);
  assert.equal(change('a: | # 注\n  x\n  y\nb: 1\n','a','x\ny\n','变更'), 'a: "变更" # 注\nb: 1\n');
});

test('空字段、零、复选框、清空、日期与单字符串标签转换',()=>{
  for (const src of ['a:\nb: 1','a: # 空\nb: 1','a:']) {
    for (const value of [false,0,'0123','2026-12-16','2026-12-16T12:00:00+08:00',['a','b']]) change(src,'a',null,value);
  }
  change('tags: 日常','tags','日常',['日常','项目/总结']);
  change('a: true','a',true,null);
  change('a: false','a',false,true);
  change('a: 0','a',0,-12.5);
});

test('列表原位修改、增加和清空，支持多种缩进及列表中的注释',()=>{
  const src='a:\n  - 1 # 一\n  - false\n  - "c"\nb: 3';
  assert.equal(change(src,'a',[1,false,'c'],[1,true,'d']),src.replace('false','true').replace('"c"','"d"'));
  assert.throws(()=>change(src,'a',[1,false,'c'],[]),/注释/);
  assert.throws(()=>change('a: [foo, # 保留\n ]','a',['foo'],[]),/注释/);
  for (const list of [' [a, b] # 尾注','\n- a\n- b','\n  - a\n  - b','\r\n  - a\r\n  - b']) {
    for (const next of [[],['[[引用]]','2026-12-16',true],['引用',false]]) change('a:'+list+'\nb: 2','a',['a','b'],next);
  }
  change('a: []','a',[],['一','二']);
});

test('拒绝覆盖并发更新、已移除或解析异常的字段，保留他处更新',()=>{
  assert.throws(()=>change('x: 2','x',1,3),/已被修改/);
  assert.throws(()=>change('x: 2','y',null,1),/移除/);
  assert.throws(()=>change('x: 2\nx: 3','x',2,4),/安全/);
  assert.throws(()=>change('x: {a: b}','x',{a:'b'},'a'),/安全/);
  assert.throws(()=>change('x: &k 1\ny: *k','x',1,3),/安全/);
  assert.throws(()=>change('x: &k 1\ny: *k','y',1,3),/安全/);
  assert.throws(()=>change('x: 2','x',2,Infinity),/安全/);
  assert.equal(change('x: 2\ny: 新内容','x',2,3),'x: 3\ny: 新内容');
});
