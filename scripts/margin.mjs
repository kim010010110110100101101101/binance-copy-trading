import { periods } from './core.mjs';

const day = 86400000;
const pageSize = 200;

// 转账记录按新到旧分页。只保留本次计算需要的转入，不把原始流水写入快照。
export async function readTransfers(portfolioId,request,now=Date.now()) {
  const deposits=[];
  const seen=new Set();
  let indexValue, total, read=0, oldest=Infinity;
  const cutoff=now-Math.max(...periods)*day;
  for (let pageNumber=1;pageNumber<=50;pageNumber++) {
    const data=await request({portfolioId,pageNumber,pageSize,indexValue});
    if (!Array.isArray(data?.list) || !data.list.length || !Number.isSafeInteger(data.total)) break;
    total ??= data.total;
    if (total!==data.total || read+data.list.length>total) break;
    for (const row of data.list) {
      if (!Number.isSafeInteger(row?.time) || row.time<=0 || row.time>oldest || !row.transType) {
        return {deposits,coveredSince:Infinity};
      }
      oldest=row.time;
      if (row.transType!=='LEAD_DEPOSIT') continue;
      if (!row.coin || row.to!=='Lead Trading Account' || !(row.amount>0) || !Number.isFinite(row.amount)) {
        return {deposits,coveredSince:Infinity};
      }
      if (row.coin!=='USDT') continue;
      const key=row.time+':'+row.amount;
      if (!seen.has(key)) deposits.push({time:row.time,amount:row.amount});
      seen.add(key);
    }
    read+=data.list.length;
    if (read===total) return {deposits,coveredSince:0};
    if (oldest<cutoff || !data.indexValue || data.indexValue===indexValue) break;
    indexValue=data.indexValue;
  }
  // 若后续页缺失，只对已覆盖的短周期给出完整统计。
  return {deposits,coveredSince:oldest};
}

export function marginStats(history,days,now,start=0) {
  if (!history) return null;
  const from=now-days*day;
  const partial=history.coveredSince>from;
  const rows=history.deposits.filter(t=>t.time>from && t.time>=start && t.time<=now);
  if (!rows.length) return partial ? null : {count:0,amount:0};
  return {
    count:rows.length, amount:rows.reduce((sum,t)=>sum+Math.round(t.amount*1e8),0)/1e8,
    lastAt:rows[0].time, lastAmount:rows[0].amount, partial
  };
}
