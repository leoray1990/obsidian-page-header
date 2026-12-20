import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CachedMetadata, Pos } from 'obsidian';
import { effectiveCover, readSettings } from './config';
import { resolveCover } from './cover';
import { chooseLayout } from './rules';

const settings = readSettings({firstImageAsCover:true});
const path = '读书/地图.md';
const folder = {enabled:true, kind:'folder', pattern:'读书'};
const local = (name: string) => name.startsWith('images/') ? 'app://vault/' + name : undefined;
const noRead = (): never => assert.fail('不应读取正文或解析附件');
function range(from: number, to: number): Pos {
  return {start:{line:0, col:from, offset:from}, end:{line:0, col:to, offset:to}};
}
function embed(link: string, from=0) {
  return {link, original:'![[' + link + ']]', position:range(from,from + link.length + 5)};
}

test('旧配置默认不启用首图，关闭封面不解析图片',()=>{
  const opts = readSettings({rules:[{...folder,layout:'card'}]});
  assert.equal(opts.firstImageAsCover,false);
  assert.equal(effectiveCover(opts,opts.rules[0]).firstImageAsCover,false);
  assert.equal(resolveCover(opts,{embeds:[embed('images/图.png')]},noRead,noRead),undefined);
  assert.equal(resolveCover({...settings,showCover:false},{frontmatter:{cover:'images/图.png'}},noRead,noRead),undefined);
});

test('规则未填项动态继承全局，显式关闭生效，首条匹配后不再合并后续规则',()=>{
  const opts = readSettings({defaultLayout:'compact',coverKeys:['poster'],firstImageAsCover:true,rules:[
    {...folder,firstImageAsCover:false,coverKeys:['  ']},
    {...folder,showCover:false,layout:'card'},
  ]});
  const result = chooseLayout(path,opts.defaultLayout,opts.rules);
  assert.equal(result.layout,'compact');
  assert.equal(result.rule,opts.rules[0]);
  assert.deepEqual(effectiveCover(opts,result.rule),{showCover:true,coverKeys:['poster'],firstImageAsCover:false});
  opts.defaultLayout='card';
  opts.coverKeys=['背景'];
  assert.equal(chooseLayout(path,opts.defaultLayout,opts.rules).layout,'card');
  assert.deepEqual(effectiveCover(opts,result.rule).coverKeys,['背景']);
  assert.equal(effectiveCover(opts,opts.rules[1]).showCover,false);
});

test('仅按规则开启，持久化后保留自定义顺序，非法值不覆盖全局',()=>{
  const opts = readSettings({showCover:false,rules:[
    {...folder,showCover:true,firstImageAsCover:true,coverKeys:[' poster ','cover']},
    {...folder,firstImageAsCover:'true',showCover:1,coverKeys:null},
  ]});
  const copy=readSettings(JSON.parse(JSON.stringify(opts)));
  assert.deepEqual(effectiveCover(copy,copy.rules[0]),{showCover:true,firstImageAsCover:true,coverKeys:['poster','cover']});
  assert.deepEqual(effectiveCover(copy,copy.rules[1]),effectiveCover(copy,null));
  assert.equal(opts.showCover,false);
});

test('旧版布局不变，切回跟随全局后重载仍保留其他规则选项',()=>{
  const opts=readSettings({rules:[
    {...folder,layout:'compact',firstImageAsCover:true}, {...folder,layout:'card'},
  ]});
  assert.equal(chooseLayout(path,'card',opts.rules).layout,'compact');
  assert.equal(chooseLayout(path,'compact',opts.rules.slice(1)).layout,'card');
  opts.rules[0].layout=undefined;
  const copy=readSettings(JSON.parse(JSON.stringify(opts)));
  assert.equal(chooseLayout(path,'card',copy.rules).layout,'card');
  assert.equal(chooseLayout(path,'compact',copy.rules).layout,'compact');
  assert.equal(copy.rules[0].firstImageAsCover,true);
});

test('长串未闭合图片标记不影响末尾独立图片',()=>{
  const src='!['.repeat(50000)+'![](https://example.org/cover.png)';
  assert.deepEqual(resolveCover(settings,{},noRead,()=>src),{src:'https://example.org/cover.png'});
});

test('按属性顺序优先找库内图片，保留属性名、子路径和别名，不加载属性中的网址',()=>{
  const cache={frontmatter:{Cover:'https://example.org/a.jpg',封面:'![[images/图.png#片段|120]]',image:'images/图2.png'}};
  assert.deepEqual(resolveCover(settings,cache,local,noRead),{key:'封面',src:'app://vault/images/图.png'});
  for (const cover of ['https://example.org/x.jpg','file:///x.jpg','//host/x.jpg','data:image/png','javascript:img.png'])
    assert.equal(resolveCover(settings,{frontmatter:{cover}},noRead,()=>''),undefined);
});

test('无属性笔记和无可用封面的笔记按嵌入顺序，跳过笔记、PDF、失效路径和元数据',()=>{
  const cache: CachedMetadata = {frontmatterPosition:range(0,14),embeds:[
    embed('images/yaml.jpg',2),embed('笔记.md',16),embed('images/书.pdf',36),
    embed('broken.jpg',58),embed('images/落日 大图.webp',72),embed('images/较晚.jpg',102)
  ]};
  for (const frontmatter of [undefined,{cover:'missing.png'}]) {
    assert.deepEqual(resolveCover(settings,{...cache,frontmatter},local,()=>''),{src:'app://vault/images/落日 大图.webp'});
  }
  assert.deepEqual(resolveCover(settings,{embeds:[embed('images/海.jpg')]},local,noRead),{src:'app://vault/images/海.jpg'});
});

test('正文中的远程图片和本地图片按出现顺序比较，识别无扩展名地址、圆括号和描述',()=>{
  const text='看看 ![图](https://example.org/api?name=sky(day) "黄昏")\n![[images/日落.png]]';
  const cache={embeds:[embed('images/日落.png',text.indexOf('![['))]};
  assert.equal(resolveCover(settings,cache,local,()=>text)?.src,'https://example.org/api?name=sky(day)');
  const reverse='看看 ![[images/日落.png]]\n![](https://example.org/api)';
  assert.equal(resolveCover(settings,{embeds:[embed('images/日落.png',3)]},local,()=>reverse)?.src,'app://vault/images/日落.png');
  assert.equal(resolveCover(settings,{},local,()=>'![图](<http://example.org/a.png>)')?.src,'http://example.org/a.png');
});

test('跳过 YAML、代码、注释、转义示例、危险地址和普通链接',()=>{
  const fake='![](https://example.org/skip.png)';
  const yaml='---\n说明: "'+fake+'"\n---\n';
  const code='\x60\x60\x60md\n'+fake+'\n\x60\x60\x60\n';
  const text=yaml+code+[
    '\x60'+fake+'\x60','%%'+fake+'%%','<!--'+fake+'-->','\\'+fake,
    '![](file:///a.jpg)','![](data:image/png;base64,...)','![](javascript:abc)',
    '![](https://user:pw@example.org/a.png)','[普通链接](https://example.org/a.png)',
    '![图](https://example.org/show.png)',
  ].join('\n');
  const cache = {frontmatterPosition:range(0,yaml.length),sections:[{type:'code',position:range(yaml.length,yaml.length+code.length)}]};
  assert.deepEqual(resolveCover(settings,cache,noRead,()=>text),{src:'https://example.org/show.png'});
});
