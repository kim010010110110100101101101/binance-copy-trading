import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { leadBalance } from '../scripts/style-source.mjs';
import { binanceRanks,okxRanks,okxBalance,checkRanks,refreshOkx,venues } from '../scripts/platforms.mjs';

const ten=make=>Array.from({length:10},(_,i)=>make(i));
const id=i=>'12345678901234567'+i;
const okx=()=>({code:'0',data:[{ranks:ten(i=>({
  uniqueCode:id(i),nickName:'同名',aum:String(1000-i),ccy:'USDT',copyTraderNum:'5',
  pnlRatio:'-0.15',winRatio:'0.5824',pnl:'-150.8'
}))}]});

test('本人带单余额只取本项目 USDT 余额，零余额与缺失分开',()=>{
  const detail={leadPortfolioId:id(1),initInvestAsset:'USDT',marginBalance:'99.33333333'};
  assert.equal(leadBalance(detail,id(1)),99.33333333);
  assert.equal(leadBalance(detail,id(0)),null);
  assert.equal(leadBalance({...detail,initInvestAsset:'BTC'},id(1)),null);
  for (const value of [null,'','****','0 USDT',true,undefined]) {
    assert.equal(leadBalance({...detail,marginBalance:value},id(1)),null);
  }
  assert.equal(leadBalance({...detail,marginBalance:'0.0'},id(1)),0);
});

test('OKX 收益率和胜率换算成百分数，余额独立于投资额和管理规模',()=>{
  const r=okxRanks(okx())[0];
  assert.equal(r.roi,-15);
  assert.equal(r.winRate,58.24);
  assert.equal(r.balance,null);
  const response={code:'0',data:[{nonPeriodicPart:[{functionId:'investAmt',value:'1000'}]}]};
  assert.equal(okxBalance(response),null);
  response.data[0].nonPeriodicPart.push({functionId:'asset',title:'Lead trade assets (USDT)',value:'0'});
  assert.equal(okxBalance(response),0);
});

test('最新跨平台总榜收录币安 20 位和 OKX 10 位',()=>{
  const read=file=>JSON.parse(readFileSync('docs/data/'+file+'.json','utf8'));
  const {platforms}=read('days/'+read('index').latest).futures;
  assert.deepEqual(venues,['binance','okx']);
  assert.deepEqual(Object.keys(platforms).sort(),venues);
  assert.equal(platforms.binance.rows.length,20);
  assert.equal(platforms.okx.rows.length,10);
  for (const key of venues) checkRanks(key,platforms[key].rows);
});

test('跨平台总榜的币安规模取项目总资产，缺失时拒绝混用其他金额',()=>{
  const ids=Array.from({length:20},(_,i)=>id(i));
  const profiles=Object.fromEntries(ids.map((key,i)=>[key,{
    name:key,count:3,aum:100-i,copyAum:i,marginBalance:5,
    windows:{90:{roi:5,pnl:1,mdd:2,winRate:50}}
  }]));
  const rows=binanceRanks(ids,profiles);
  assert.throws(()=>binanceRanks(ids.slice(0,19),profiles),/不完整/);
  assert.throws(()=>binanceRanks(ids.slice(0,10),profiles),/不完整/);
  assert.deepEqual(rows.map(r=>r.aum),ids.map(key=>profiles[key].aum));
  delete profiles[ids[1]].aum;
  assert.throws(()=>binanceRanks(ids,profiles),/管理规模/);
});

test('不完整、乱序及重复排名不能覆盖上次成功记录，原始采集时间不变',async()=>{
  const rows=okxRanks(okx());
  assert.throws(()=>checkRanks('okx',rows.slice(1)));
  assert.throws(()=>checkRanks('okx',rows.toReversed()));
  assert.throws(()=>checkRanks('okx',[rows[0],...rows.slice(0,9)]));
  const saved={capturedAt:'2026-12-31T01:00:00.000Z',rows};
  const data=await refreshOkx(saved,async()=>[]);
  assert.deepEqual(data,{...saved,stale:true});
  const current=await refreshOkx(data,async()=>rows);
  assert(!current.stale);
  assert.deepEqual(current.rows,rows);
});

test('总榜按规模合并，跨平台同名、同 ID 分开，保留平台内排名',()=>{
  const js=readFileSync('docs/assets/app.js','utf8');
  const helper=js.slice(js.indexOf('function marketRows'),js.indexOf('function marketsPage'));
  const merge=runInNewContext(helper+'\nmarketRows',{venues:Object.fromEntries(venues.map(key=>[key,true]))});
  const rows=okxRanks(okx());
  const binance=rows.concat(rows.map((r,i)=>({...r,id:id(i+10),aum:r.aum-10})));
  const result=merge({binance:{rows:binance},okx:{rows},inactive:{rows}});
  assert.equal(result.length,30);
  assert.equal(result[3].position,2);
  assert.equal(result.at(-1).rank,30);
  assert.equal(result.at(-1).position,20);
  assert(result.every((r,i)=>!i || result[i-1].aum>=r.aum));
  assert.equal(merge({okx:{rows}}).length,10);
});
