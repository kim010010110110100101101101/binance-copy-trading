import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';

export const venues=['binance','okx','bitget'];
const numeric=v=>typeof v==='number' || (typeof v==='string' && /^-?\d+(\.\d+)?$/.test(v));
const number=v=>numeric(v) && Number.isFinite(+v) ? +v : null;
const percent=v=>number(v)==null ? null : +(100*Number(v)).toFixed(8);

// 单个平台必须有十名不同的交易员。项目 ID 用于外链，交易员 ID 用于去重。
export function checkRanks(platform,rows) {
  assert(venues.includes(platform) && rows.length===10,platform+' 榜单不完整');
  const ids=new Set();
  for (const [index,r] of rows.entries()) {
    assert(typeof r.id==='string' && /^[a-zA-Z0-9]{8,40}$/.test(r.id) && !ids.has(r.id),'带单员 ID 异常');
    ids.add(r.id);
    assert(typeof r.name==='string' && r.name.trim());
    assert(r.projectId==null || (typeof r.projectId==='string' && /^\d{10,25}$/.test(r.projectId)));
    assert(Number.isFinite(r.aum) && r.aum>=0 && (!index || rows[index-1].aum>=r.aum),'管理规模或排序异常');
    assert(Number.isSafeInteger(r.count) && r.count>=0);
    for (const k of ['balance','roi','pnl','winRate','mdd']) assert(r[k]===null || Number.isFinite(r[k]),k+' 无效');
  }
  return rows;
}

export function binanceRanks(ids,profiles) {
  return checkRanks('binance',ids.map(id=>{
    const p=profiles[id],m=p.windows[90];
    return {id,name:p.name,aum:p.copyAum,count:p.count,balance:p.marginBalance,
      roi:m.roi,pnl:m.pnl,winRate:m.winRate,mdd:m.mdd};
  }));
}

export function okxRanks(response) {
  assert(response?.code==='0' && Array.isArray(response.data?.[0]?.ranks),'OKX 排名不可用');
  return checkRanks('okx',response.data[0].ranks.slice(0,10).map(r=>{
    assert(r.ccy==='USDT');
    return {id:r.uniqueCode,name:r.nickName,aum:number(r.aum),count:number(r.copyTraderNum),
      balance:null,roi:percent(r.pnlRatio),pnl:number(r.pnl),winRate:percent(r.winRatio),mdd:null};
  }));
}

export function okxBalance(response) {
  const items=response?.data?.[0]?.nonPeriodicPart;
  const asset=Array.isArray(items) && items.find(item=>item.functionId==='asset');
  return response?.code==='0' && asset?.title?.includes('USDT') ? number(asset.value) : null;
}

export function bitgetRanks(response) {
  assert(response?.code==='200' && Array.isArray(response.data?.rows),'Bitget 排名不可用');
  const seen=new Set(),rows=[];
  for (const r of response.data.rows) {
    if (seen.has(r.traderUid)) continue;
    seen.add(r.traderUid);
    const fields=Object.fromEntries(r.itemVoList.map(item=>[item.showColumnCode,number(item.comparedValue)]));
    assert(r.klineProfit?.dataCycle===90,'Bitget 业绩周期异常');
    rows.push({id:r.traderUid,projectId:r.portfolioId??null,name:r.displayName||r.traderNickName,
      aum:fields.total_follow_trade_amount,count:number(r.followCount),
      balance:r.showEquit===true?number(r.totalEquity):null,roi:fields.profit_rate??null,
      pnl:fields.total_income??null,winRate:fields.winning_rate??null,mdd:fields.max_retracement??null});
    if (rows.length===10) break;
  }
  return checkRanks('bitget',rows);
}

async function json(url,body) {
  const res=await fetch(url,{signal:AbortSignal.timeout(10000),
    ...(body && {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})});
  if (!res.ok) throw Error('HTTP '+res.status);
  return res.json();
}

async function okx() {
  const rows=okxRanks(await json('https://www.okx.com/api/v5/copytrading/public-lead-traders?instType=SWAP&sortType=aum&limit=10'));
  // 排行接口的 investAmt 并非当前带单资产，余额只取详情页明确公布的 asset。
  for (const row of rows) {
    try {
      await wait(450);
      const data=await json('https://www.okx.com/priapi/v5/ecotrade/public/trader/trade-data?latestNum=0&bizType=SWAP&uniqueName='+row.id);
      row.balance=okxBalance(data);
    } catch (e) {
      console.warn('OKX 带单资产不可用',e.message);
      if (/HTTP (403|429|451)/.test(e.message)) break;
    }
  }
  return rows;
}

async function bitget() {
  // 资产管理规模降序，不应用网页默认的「收益 >= 0」筛选。
  return bitgetRanks(await json('https://www.bitget.com/v1/trigger/public/uta/traderView',
    {pageNo:1,pageSize:30,sortRule:9,sortFlag:0,dataCycle:90}));
}

export async function otherRanks(previous={},sources={okx,bitget}) {
  return Object.fromEntries(await Promise.all(Object.entries(sources).map(async ([key,read])=>{
    try {
      const rows=checkRanks(key,await read());
      console.log(key,'合约带单员',rows.length,'位');
      return [key,{capturedAt:new Date().toISOString(),rows}];
    } catch (e) {
      console.warn(key,'本次采集失败，保留原采集时间及上次榜单',e.message);
      return [key,previous[key]?{...previous[key],stale:true}:null];
    }
  })));
}
