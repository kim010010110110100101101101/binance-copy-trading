import { setTimeout as wait } from 'node:timers/promises';
import { periods } from './core.mjs';
import { readTransfers, marginStats } from './margin.mjs';
const days = 90;

const root = 'https://www.binance.com/bapi/futures/v1/';
const detail = 'public/future/copy-trade/lead-portfolio/performance';
const history = 'friendly/future/copy-trade/lead-portfolio/position-history';
const transfers = 'friendly/future/copy-trade/lead-portfolio/transfer-history';
const pageSize = 100;
const pageLimit = 5;

export function orderStats(data, days) {
  if (data?.timeRange !== days+'D') return null;
  const {winOrders:won,totalOrder:total} = data;
  if (![won,total].every(Number.isSafeInteger) || won<0 || total<won) return null;
  return {won,total};
}

export function mixStats(data, days) {
  if (data?.timeRange !== days+'D' || !Array.isArray(data.data)) return null;
  const parts=data.data;
  if (!parts.length || parts.some(p=>typeof p?.asset!=='string' || !p.asset.trim() ||
      !Number.isFinite(p.volume) || p.volume<0 || p.volume>100)) return null;
  const sum=parts.reduce((s,p)=>s+p.volume,0);
  if (Math.abs(sum-100)>1) return null;
  return parts.filter(p=>p.volume>0).map(p=>[p.asset,p.volume]).sort((a,b)=>b[1]-a[1]);
}

// Only retain summaries. A closed position can include many partial fills.
export function sampleStats(data, now) {
  if (!Array.isArray(data?.list)) return null;
  const firstDay=(Math.floor(now/86400000)-days+1)*86400000;
  const positions=new Map();
  for (const p of data.list) {
    if (p.status!=='All Closed'||!p.positionId||!['Long','Short'].includes(p.side) ||
        !Number.isSafeInteger(p.opened)||!Number.isSafeInteger(p.closed)||
        p.opened<=0||p.closed<p.opened||p.closed<firstDay||p.closed>now||!Number.isFinite(p.closingPnl)) continue;
    positions.set(p.positionId,p);
  }
  const byPeriod={};
  if (positions.size) {
    const list=[...positions.values()];
    const n=list.length;
    // Count overlap only at entries inside the window. Older positions can
    // still be active at entry. A close and open at the same time don't overlap.
    // A timestamp alone is insufficient evidence for an entry assessment.
    const entries=list.filter(p=>p.opened>=firstDay && typeof p.symbol==='string' && p.symbol.trim() &&
      Number.isFinite(p.avgCost) && p.avgCost>0 && Number.isFinite(p.maxOpenInterest) && p.maxOpenInterest>0);
    let sameSide=0,peakOpen=0,peakSide=0;
    for (const entry of entries) {
      const other=list.filter(p=>p!==entry && p.opened<=entry.opened && entry.opened<p.closed);
      const aligned=other.filter(p=>p.side===entry.side).length;
      if (aligned) sameSide++;
      peakOpen=Math.max(peakOpen,other.length+1);
      peakSide=Math.max(peakSide,aligned+1);
    }
    const median=items=>{
      if (!items.length) return null;
      const times=items.map(p=>p.closed-p.opened).sort((a,b)=>a-b);
      return Math.round((times[Math.floor((times.length-1)/2)]+times[Math.floor(times.length/2)])/120000);
    };
    const pnl=list.map(p=>p.closingPnl);
    const gains=pnl.filter(v=>v>0),losses=pnl.filter(v=>v<0);
    const sum=xs=>xs.reduce((s,x)=>s+x,0);
    byPeriod[days]={
      n,long:list.filter(p=>p.side==='Long').length,
      entries:entries.length,sameSide,peakOpen,peakSide,
      medianMinutes:median(list),
      winMinutes:median(list.filter(p=>p.closingPnl>0)),
      lossMinutes:median(list.filter(p=>p.closingPnl<0)),
      longPnl:+sum(list.filter(p=>p.side==='Long').map(p=>p.closingPnl)).toFixed(4),
      shortPnl:+sum(list.filter(p=>p.side==='Short').map(p=>p.closingPnl)).toFixed(4),
      underDay:list.filter(p=>p.closed-p.opened<86400000).length,
      wins:gains.length, losses:losses.length,
      grossGains:+sum(gains).toFixed(4),grossLosses:+(-sum(losses)).toFixed(4),
      largestGain:Math.max(0,...pnl),largestLoss:-Math.min(0,...pnl),
      firstClose:Math.min(...list.map(p=>p.closed)),lastClose:Math.max(...list.map(p=>p.closed))
    };
  }
  return {limited:data.total>data.list.length||data.incomplete===true,byPeriod};
}

async function optional(path,body) {
  for (let attempt=0;attempt<2;attempt++) {
    try {
      const response=await fetch(root+path,{
        signal:AbortSignal.timeout(8000),
        ...(body && {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
      });
      if ([403,429,451].includes(response.status)) return {stop:true};
      if (response.status===200) {
        const json=await response.json();
        if (json.code==='000000' && json.success) return {data:json.data};
      }
    } catch { /* Missing supplemental data must not prevent the core leaderboard refresh. */ }
    if (attempt===0) await wait(600);
  }
  return {};
}

export function leadBalance(detail,id) {
  if (detail?.leadPortfolioId!==id || detail.initInvestAsset!=='USDT') return null;
  const raw=detail.marginBalance;
  if (typeof raw==='string' && /^-?\d+(\.\d+)?$/.test(raw) && Number.isFinite(Number(raw))) return Number(raw);
  return Number.isFinite(raw) ? raw : null;
}

// 币安详情接口的 fixedRadioMinCopyUsd 指定比跟单，profitSharingRate 已是百分数。
export function copyTerms(detail,id) {
  if (!detail || detail.leadPortfolioId!==id) return null;
  const parse=value=>{
    if (typeof value==='string' && /^\d+(\.\d+)?$/.test(value)) value=Number(value);
    return Number.isFinite(value) && value>=0 ? value : null;
  };
  const minimum=value=>detail.initInvestAsset==='USDT' ? parse(value) : null;
  const rate=parse(detail.profitSharingRate);
  return {
    fixedAmountMin:minimum(detail.fixedAmountMinCopyUsd),
    fixedRatioMin:minimum(detail.fixedRadioMinCopyUsd),
    profitSharingRate:rate>100 ? null : rate
  };
}

export async function collectSupplements(profiles,details=new Map()) {
  const deadline=Date.now()+240000;
  let stopped=false,misses=0;
  const tasks=[];
  for (const [id,p] of Object.entries(profiles)) {
    const applyDetail=detail=>{
      p.marginBalance=leadBalance(detail,id);
      p.copyTerms=copyTerms(detail,id);
    };
    applyDetail(details.get(id));
    if (p.marginBalance!=null) continue;
    tasks.push(async()=>{
      const result=await optional('friendly/future/copy-trade/lead-portfolio/detail?portfolioId='+id);
      if (result.stop) stopped=true;
      applyDetail(result.data);
      if (p.marginBalance==null) misses++;
    });
  }
  for (const [id,p] of Object.entries(profiles)) {
    tasks.push(async()=>{
      const data={total:0,list:[]};
      for (let pageNumber=1;pageNumber<=pageLimit;pageNumber++) {
        if (stopped || Date.now()>=deadline) { data.incomplete=true; break; }
        const result=await optional(history,{portfolioId:id,pageNumber,pageSize});
        if (result.stop) stopped=true;
        if (!Array.isArray(result.data?.list)) { misses++; data.incomplete=true; break; }
        data.total=result.data.total;
        data.list.push(...result.data.list);
        if (data.list.length>=data.total || !result.data.list.length) break;
        await wait(160);
      }
      p.positions=data.incomplete && !data.list.length ? null : sampleStats(data,Date.now());
    });
  }
  for (const [id,p] of Object.entries(profiles)) {
    const query='?portfolioId='+id+'&timeRange='+days+'D';
    const window=p.windows[days];
    for (const [suffix,key,parse] of [['','orders',orderStats],['/coin','mix',mixStats]]) {
      tasks.push(async()=>{
        const result=await optional(detail+suffix+query);
        if (result.stop) stopped=true;
        if (!result.data) misses++;
        window[key]=parse(result.data,days);
      });
    }
  }
  const histories=new Map();
  for (const [id,p] of Object.entries(profiles)) {
    if (p.type==='PRIVATE') continue;
    tasks.push(async()=>{
      const data=await readTransfers(id,async body=>{
        if (body.pageNumber>1) await wait(160);
        if (stopped || Date.now()>=deadline) return null;
        const result=await optional(transfers,body);
        if (result.stop) stopped=true;
        if (!result.data) misses++;
        return result.data;
      });
      histories.set(id,data);
    });
  }
  const worker=async()=>{
    while (!stopped && Date.now()<deadline && tasks.length) {
      await tasks.shift()();
      await wait(160);
    }
  };
  await Promise.all([worker(),worker()]);
  const now=Date.now();
  for (const [id,p] of Object.entries(profiles)) {
    for (const n of periods) p.windows[n].margin=marginStats(histories.get(id),n,now,p.start);
  }
  console.log('风格及转账数据',Object.keys(profiles).length,'个合约项目，未取得的请求',misses+tasks.length);
  if (misses||tasks.length) console.warn('部分补充数据不可用，保留各项目已取得的指标。');
  return new Date(now).toISOString();
}
