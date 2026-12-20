import assert from 'node:assert/strict';
import { test } from 'node:test';
import { effectivePriority, readSettings } from './config';
import { compactStyle, fieldsOf, isPinned, linkOf, ordered, shortText, spansRow, plain } from './properties';
import { chooseLayout } from './rules';

test('七种原生类型、时区及长字符串保留，类型提示优先于字符串推断',()=>{
  const fm = {
    desc:'无空格'.repeat(100), tags:['日常','城市/散步'], count:-3.14, archived:false,
    aliases:['[[笔记|短名]]',3], date:'2026-12-16', updated:'2026-12-16T14:23:45+08:00',
  };
  const fields = fieldsOf(fm);
  assert.deepEqual(fields.map(f=>f.kind),['text','tags','number','checkbox','list','date','datetime']);
  assert.equal(shortText(fm.updated,'datetime'),'2026.12.16 14:23');
  assert.equal(fields[6].value,fm.updated);
  assert.equal(fieldsOf({code:fm.date},()=> 'text')[0].kind,'text');
  assert.equal(spansRow(fields[0]),true);
  assert.equal(plain(fields[0].value),fm.desc);
});

test('单行即便置顶也隐藏空值，资料卡保留置顶空值，0 与 false 正常展示',()=>{
  const fields = fieldsOf({blank:null, check:false, budget:0, keywords:[], text:' ', list:[' ',null]});
  assert.deepEqual(fields.map(f=>f.empty),[true,false,false,true,true,true]);
  assert.deepEqual(ordered(fields,readSettings(null)).map(f=>f.key),['check','budget']);
  const settings = readSettings({priority:['BUDGET','blank']});
  assert.deepEqual(ordered(fields,settings).map(f=>f.key),['budget','check']);
  assert.deepEqual(ordered(fields,{...settings,defaultLayout:'card'}).map(f=>f.key),['budget','blank','check']);
  assert.equal(isPinned(settings.priority,'Budget'),true);
  assert.equal(shortText(0),'0');
  assert.equal(shortText(false),'未勾选');
});

test('第一条规则属性优先，全局补位并去重，空规则继承，互不污染',()=>{
  const settings = readSettings({defaultLayout:'card',priority:['status','URL','date'],rules:[
    {id:'1',kind:'folder',pattern:'项目',layout:'compact',enabled:true,priority:['空','url','预算']},
    {id:'2',kind:'filename',pattern:'周报-*',layout:'card',enabled:true,priority:['date']},
    {id:'3',kind:'regex',pattern:'每日',layout:'compact',enabled:true},
  ]});
  const fields=fieldsOf({status:'已完成',date:'2026-12-16',预算:0,URL:'网址',空:null});
  const order=(path:string)=>ordered(fields,settings,undefined,
    chooseLayout(path,settings.defaultLayout,settings.rules).rule).map(f=>f.key);
  assert.deepEqual(order('项目/周报-1.md'),['URL','预算','status','date']);
  assert.deepEqual(order('周报-1.md'),['date','status','URL','预算']);
  assert.deepEqual(order('每日.md'),order('其他.md'));
  assert.deepEqual(effectivePriority(settings.priority,settings.rules[0]),['空','url','预算','status','date']);
  const copy=readSettings(settings);
  copy.rules[0].priority?.push('计数');
  assert.deepEqual(settings.rules[0].priority,['空','url','预算']);
  assert.deepEqual(settings.priority,['status','URL','date']);
});

test('单行名称和图标独立控制，允许单独关闭图标并恢复旧版默认值',()=>{
  const [date,tags,value,flag]=fieldsOf({date:'2026-12-16',tags:['A'],code:0,flag:false});
  const opts = readSettings({compactLabels:'hide',iconOverrides:[
    {key:'CODE',icon:'none'},{key:'Tags',icon:'lucide-star'},{key:'',icon:'abc'}
  ]});
  assert.deepEqual(compactStyle(tags,opts),{icon:'lucide-star',showLabel:false});
  assert.deepEqual(compactStyle(value,opts),{icon:'',showLabel:false});
  assert.equal(compactStyle(flag,opts).icon,'square');
  const copy=readSettings(opts);
  opts.compactIcons=false;
  opts.compactLabels='show';
  for(const f of [date,tags,value,flag]) assert.deepEqual(compactStyle(f,opts),{icon:'',showLabel:true});
  assert.equal(copy.iconOverrides.length,2);
  assert.equal(compactStyle(date,readSettings({})).showLabel,false);
  assert.equal(compactStyle(value,readSettings({})).showLabel,true);
});

test('仅显式进度字段显示进度条，封面只排除已实际展示的键',()=>{
  const values = {cover:'[[cover.png]]',progress:42.5, rating:50, 进度:-1, 阅读进度:108, Status:'已读'};
  const fields = fieldsOf(values);
  assert.deepEqual(fields.map(f=>f.role),['normal','progress','normal','normal','normal','status']);
  assert.equal(ordered(fields,readSettings(null),'cover').length,5);
  assert.equal(ordered(fields,readSettings(null))[0].key,'Status');
  assert.deepEqual(fields.map(f=>f.key),Object.keys(values));
});

test('双链别名和子路径保留，可访问的外链限 HTTP(S)，其他串只作为文本显示',()=>{
  assert.deepEqual(linkOf('[[目录/名字#标题|短名]]'),{external:false,target:'目录/名字#标题',title:'短名'});
  assert.equal(linkOf('![[图片.png|300]]')?.target,'图片.png');
  const url='https://example.org/search?q='+'long'.repeat(90);
  assert.equal(shortText(url),'example.org');
  assert.equal(linkOf(url)?.target,url);
  for(const item of ['javascript:alert(1)','data:text/html,xxx','file:///test','obsidian://open','https://','[[ ]]','普通文本'])
    assert.equal(linkOf(item),null);
});

test('容错处理嵌套字段、用户自定义 position 与同名原型字段',()=>{
  assert.equal(fieldsOf({position:{start:{},end:{}}}).length,0);
  const fields=fieldsOf({position:'左',constructor:'示例',group:{a:1}});
  assert.equal(fields[0].value,'左');
  assert.equal(fields[1].label,'constructor');
  assert.equal(fields[2].kind,'object');
  assert.equal(fieldsOf({}).length,0);
});

test('设置读取去重、钳制卡片上限、跳过不合法类型并隔离保存快照',()=>{
  const value=readSettings({defaultLayout:'bad',priority:[' a ','a',1],cardLimit:100,rules:[
    {id:'t',kind:'folder',pattern:'读书',layout:'card',enabled:true},
    {id:'t',kind:'regex',pattern:'[',layout:'native',enabled:true},
    {id:'x',kind:'missing',layout:'compact'},null]});
  assert.equal(value.defaultLayout,'compact');
  assert.deepEqual(value.priority,['a']);
  assert.equal(value.rules.length,2);
  assert.notEqual(value.rules[0].id,value.rules[1].id);
  assert.equal(value.cardLimit,10);
  const snap=readSettings(value);
  value.rules[0].pattern='changed';
  assert.equal(snap.rules[0].pattern,'读书');
});
