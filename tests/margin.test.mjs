import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { readTransfers, marginStats } from '../scripts/margin.mjs';
import { periods } from '../scripts/core.mjs';

const day=86400000;
const now=Date.parse('2026-12-31T07:57:00+08:00');
const deposit=(time,amount=100,overrides={})=>({
  time,amount,to:'Lead Trading Account',transType:'LEAD_DEPOSIT',coin:'USDT',...overrides
});
const page=list=>readTransfers('abc',async()=>({total:list.length,list}),now);

test('只统计带单账户追加转入的 USDT，排除初始资金、费用、转出和跟单资金',async()=>{
  const history=await page([
    deposit(now,0.12345678),deposit(now-1,50000),
    deposit(now-2,1000,{transType:'LEAD_WITHDRAW',to:'Fiat and Spot'}),
    deposit(now-3,1,{transType:'LEAD_FEE_DEPOSIT',coin:'BNB'}),
    deposit(now-4,500,{transType:'COPY_DEPOSIT'}),
    deposit(now-5,2,{coin:'USDC'}),
    deposit(now-6,5000,{transType:'LEAD_INVEST'})
  ]);
  assert.deepEqual(marginStats(history,7,now),{
    count:2, amount:50000.12345678, lastAt:now, lastAmount:0.12345678, partial:false
  });
});

test('按快照时刻滚动计算五档周期，排除起点、项目成立前和未来转入',async()=>{
  const list=[deposit(now+1),deposit(now)];
  for (const n of periods.toSorted((a,b)=>a-b)) list.push(deposit(now-n*day+1),deposit(now-n*day));
  const history=await page(list);
  for (const [i,n] of periods.toSorted((a,b)=>a-b).entries()) {
    assert.equal(marginStats(history,n,now).count,2*i+2);
  }
  assert.equal(marginStats(history,365,now,now-2*day).count,1);
  assert.deepEqual(marginStats(history,7,now+7*day+1),{count:0,amount:0});
});

test('跨页按游标读取，重复转入不重复统计，短周期完整和长周期缺页分开显示',async()=>{
  const calls=[];
  const pages=[
    {list:[deposit(now-day),deposit(now-2*day)],total:6,indexValue:'a'},
    {list:[deposit(now-2*day),deposit(now-8*day)],total:6,indexValue:'b'},
    null
  ];
  const history=await readTransfers('abc',async body=>{
    calls.push([body.portfolioId,body.pageNumber,body.indexValue]);
    return pages.shift();
  },now);
  assert.deepEqual(calls,[['abc',1,undefined],['abc',2,'a'],['abc',3,'b']]);
  assert.equal(marginStats(history,7,now).count,2);
  assert.equal(marginStats(history,7,now).partial,false);
  assert.equal(marginStats(history,30,now).count,3);
  assert.equal(marginStats(history,30,now).partial,true);
});

test('无法核实与完整记录中未见转入分开处理',async()=>{
  const withdrawal=deposit(now-day,500,{transType:'LEAD_WITHDRAW',to:'Fiat and Spot'});
  for (const data of [undefined,await page([]),await page([deposit(now,-1)]),
    await page([deposit(now,500,{to:'Fiat and Spot'})]),
    await readTransfers('abc',async()=>({list:[withdrawal],total:20}),now)]) {
    assert.equal(marginStats(data,7,now),null);
  }
  assert.deepEqual(marginStats(await page([withdrawal]),7,now),{count:0,amount:0});
});

test('项目备注按所选周期显示，旧快照和私域不借用其他项目的转入',()=>{
  const source=readFileSync('docs/assets/app.js','utf8');
  const helpers=source.slice(source.indexOf('function marginInfo'),source.indexOf('function focusPanel'));
  const ctx={activePeriod:()=>7,fmt:String,esc:String,china:v=>new Date(v).toISOString()};
  const ui=runInNewContext(helpers+'\n({marginBadge,marginDetail,marginInfo})',ctx);
  const metrics={};
  const row={type:'PUBLIC',metrics};
  assert.equal(ui.marginBadge(row),'');
  assert.match(ui.marginDetail(row),/未采集/);
  metrics.margin=null;
  assert.match(ui.marginBadge({...row,type:'PRIVATE'}),/私域未公开/);
  assert.match(ui.marginBadge(row),/无法核实/);
  metrics.margin={count:0,amount:0};
  assert.equal(ui.marginBadge(row),'');
  metrics.margin={count:2,amount:50000,lastAt:now,lastAmount:40000,partial:false};
  assert.match(ui.marginBadge(row),/7 天内补保证金 · 2 笔/);
  assert.match(ui.marginDetail(row),/共 50,000 USDT/);
  assert.match(ui.marginDetail(row),/40,000 USDT/);
  ctx.activePeriod=()=>30;
  metrics.margin.partial=true;
  assert.match(ui.marginBadge(row),/30 天内补保证金 · 至少 2 笔/);
});
