import assert from 'node:assert/strict';
import { test } from 'node:test';
import { listValue, scalarValue, timeInput, type DraftItem } from './values';

test('文本双链与首尾空格不改变，清空和复选框三态独立', () => {
  const link = '  [[读书/书名#结语|别名]]  ';
  assert.equal(scalarValue('text',link),link);
  assert.equal(scalarValue('text','123'),'123');
  assert.equal(scalarValue('checkbox','true'),true);
  assert.equal(scalarValue('checkbox','false'),false);
  assert.throws(()=>scalarValue('checkbox','yes'));
  for (const kind of ['text','number','checkbox','date','datetime'] as const) {
    assert.equal(scalarValue(kind,'   '),null);
  }
});

test('数字可输入零、负数、小数和科学计数法，避免过大、下溢和静默舍入', () => {
  for (const raw of ['0','-123.40','+.501','1000.','001.234','2.02e-6','+1e+4','9007199254740991']) {
    assert.equal(scalarValue('number',raw),Number(raw));
  }
  for (const raw of ['1+2','1,012','12px','0x10','NaN','Infinity','1e309','1e-599','9007199254740993','0.1234567890123456789']) {
    assert.throws(()=>scalarValue('number',raw),raw);
  }
});

test('日期区分闰年和非法日期，datetime-local 保留秒、小数位与原时区', () => {
  assert.equal(scalarValue('date','2000-02-29'),'2000-02-29');
  for (const raw of ['1900-02-29','2026-12-00','2024-04-31','2024-13-01','2026-02-2']) {
    assert.throws(()=>scalarValue('date',raw));
  }
  const prior = '2026-11-30 16:13:00+08:00';
  assert.deepEqual(timeInput(prior),{raw:'2026-11-30T16:13:00',zone:'+08:00',native:true});
  assert.equal(scalarValue('datetime','2026-12-01T17:15',prior,true),'2026-12-01 17:15:00+08:00');
  assert.equal(scalarValue('datetime','2026-12-01T17:15:29',prior,true),'2026-12-01 17:15:29+08:00');
  assert.equal(scalarValue('datetime','2026-12-01T17:15',null,true),'2026-12-01T17:15:00');
  assert.equal(scalarValue('datetime','2026-12-01T17:15:31.5','2026-12-01T15:12:31.500Z',true),'2026-12-01T17:15:31.500Z');
  assert.equal(scalarValue('datetime','2026-12-01T17:15','2026-12-01T15:12-0800',true),'2026-12-01T17:15-0800');
  const precise = '2026-12-01T17:15:30.000004Z';
  assert.equal(timeInput(precise).native,false);
  assert.equal(scalarValue('datetime',precise),precise);
  for (const raw of ['2026-02-29T23:30','2026-10-09T24:00','2026-10-09T09:61','2026-10-09T13:00:93+0100','2026-10-09T09:18+2599']) {
    assert.throws(()=>scalarValue('datetime',raw));
  }
});

test('列表逐行保留原始类型，支持增删、双链、清空和变更类型', () => {
  const rows: DraftItem[] = [
    {kind:'text', raw:'[[有,逗号|短名]]'}, {kind:'number', raw:'0',original:123},
    {kind:'checkbox', raw:'false',original:true}, {kind:'text', raw:'001',original:'001'},
    {kind:'text', raw:'',original:null}, {kind:'text', raw:''}, {kind:'number',raw:'-0.123',original:'-0.123'},
  ];
  assert.deepEqual(listValue(rows,false),['[[有,逗号|短名]]',0,false,'001',null,-0.123]);
  rows.shift();
  assert.deepEqual(listValue(rows,false),[0,false,'001',null,-0.123]);
  assert.deepEqual(listValue([],false),[]);
  assert.throws(()=>listValue([{kind:'number',raw:'abc'}],false),/第 1 项/);
  assert.throws(()=>listValue([{kind:'text',raw:'内部结构',original:{x:1}}],false),/嵌套/);
});

test('标签可去掉首个 #，支持多级及 Unicode，拒绝重复、空格、纯数字和空层级', () => {
  const tags = (...raws: string[]) => listValue(raws.map(raw=>({kind:'text',raw})),true);
  assert.deepEqual(tags('#阅读/意大利','2026-计划','📚',''),['阅读/意大利','2026-计划','📚']);
  assert.throws(()=>tags('Topic','#topic'),/第 2 项/);
  for (const invalid of ['#','##标签','#A #B','a//b','one,two','a:b','a，b','/topic','2026']) {
    assert.throws(()=>tags(invalid),invalid);
  }
});
