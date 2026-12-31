import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { leadBalance } from '../scripts/style-source.mjs';
import { okxRanks,okxBalance,bitgetRanks,checkRanks,otherRanks } from '../scripts/platforms.mjs';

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

test('Bitget 同一人仅取最大项目，不将百分数再次放大，不读取隐藏余额',()=>{
  const rows=ten(i=>({traderUid:id(i),portfolioId:id(i),displayName:'同名',showEquit:false,totalEquity:'123',
    followCount:4,klineProfit:{dataCycle:90},itemVoList:[
      {showColumnCode:'total_follow_trade_amount',comparedValue:String(900-i)},
      {showColumnCode:'profit_rate',comparedValue:'-3.5'}
    ]}));
  rows.splice(1,0,{...rows[0],portfolioId:id(12)});
  const data={code:'200',data:{rows}};
  const r=bitgetRanks(data);
  assert.equal(r[0].balance,null);
  assert.equal(r[0].roi,-3.5);
  assert.equal(r[1].id,id(1));
  rows[0].klineProfit.dataCycle=30;
  assert.throws(()=>bitgetRanks(data),/周期/);
});

test('不完整、乱序及重复排名不能覆盖上次成功记录，原始采集时间不变',async()=>{
  const rows=okxRanks(okx());
  assert.throws(()=>checkRanks('okx',rows.slice(1)));
  assert.throws(()=>checkRanks('okx',rows.toReversed()));
  assert.throws(()=>checkRanks('okx',[rows[0],...rows.slice(0,9)]));
  const saved={capturedAt:'2026-12-31T01:00:00.000Z',rows};
  const data=await otherRanks({okx:saved},{okx:async()=>[],bitget:async()=>rows});
  assert.deepEqual(data.okx,{...saved,stale:true});
  assert(!data.bitget.stale);
});

test('总榜按规模合并，跨平台同名、同 ID 分开，保留平台内排名',()=>{
  const js=readFileSync('docs/assets/app.js','utf8');
  const helper=js.slice(js.indexOf('function marketRows'),js.indexOf('function marketsPage'));
  const merge=runInNewContext(helper+'\nmarketRows',{venues:{binance:1,okx:1,bitget:1}});
  const rows=okxRanks(okx());
  const result=merge({binance:{rows},okx:{rows},bitget:{rows}});
  assert.equal(result.length,30);
  assert.equal(result[3].position,2);
  assert.equal(result.at(-1).rank,30);
  assert(result.every((r,i)=>!i || result[i-1].aum>=r.aum));
  assert.equal(merge({okx:{rows}}).length,10);
});
