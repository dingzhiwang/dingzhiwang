import test from 'node:test';
import assert from 'node:assert/strict';
import {parseCustom} from '../dist/custom.mjs';
const example = '创建「釉料样本库」，字段有釉名、温度、烧成日期';
test('新主题生成独立字段和输入类型',()=>{
  const {spec}=parseCustom(example);
  assert.equal(spec.title,'釉料样本库');
  assert.deepEqual(spec.fields.map(f=>f.type),['text','number','date']);
  assert.equal(parseCustom('做个书单'),null);
});
test('替换字段列表保留未请求变动的外观和交互设置',()=>{
  const initial=parseCustom(example).spec;
  const configured={...initial,dark:true,search:false,stats:false,accent:'#445577'};
  const {spec}=parseCustom('字段为釉名、温度、产地',configured);
  assert.deepEqual(spec,{...configured,fields:spec.fields});
  assert.deepEqual(spec.fields.slice(0,2),initial.fields.slice(0,2));
  assert.equal(spec.fields.at(-1).label,'产地');
});
test('字段追改保留稳定标识，恢复字段能找回数据',()=>{
  const {spec}=parseCustom(example);
  const add=parseCustom('新增字段 备注',spec).spec;
  assert.deepEqual(add.fields.slice(0,3),spec.fields);
  const removed=parseCustom('移除字段 温度',add).spec;
  assert.equal(parseCustom('新增字段 温度',removed).spec.fields.at(-1).key,spec.fields[1].key);
  assert.throws(()=>parseCustom('新增字段 温度',spec),/重复/);
  assert.throws(()=>parseCustom('移除字段 编号',spec),/找不到/);
  assert.equal(parseCustom('改为深色',add).spec.dark,true);
  assert.equal(parseCustom('改名为「归档」',add).spec.title,'归档');
});

test('内置书架加字段时复制书名、作者与阅读状态，原记录保持原样',async()=>{
  const {seedSpec}=await import('../dist/planner.mjs');
  const {promoteRecords}=await import('../dist/custom.mjs');
  const reading=seedSpec('reading');
  const before=[{id:'p',title:'一间自己的房间',byline:'伍尔夫',stage:1}];
  const result=parseCustom('新增字段 评分',reading);
  const [row]=promoteRecords(before,reading,result.spec);
  assert.equal(result.promoteFrom,'reading');
  assert.deepEqual(result.spec.fields.map(f=>f.label),['书名','作者','阅读状态','评分']);
  assert.deepEqual(Object.values(row.values),['一间自己的房间','伍尔夫','在读']);
  assert.equal(row.id,'p');
  assert.equal(before[0].stage,1);
});
