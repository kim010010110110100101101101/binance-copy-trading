import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { link, mkdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { familyLookup, queryList } from './binance.mjs';
import { chinaDay, idOk, metrics } from './core.mjs';

export const fullDir='docs/data/full';
const period=90;
const atCapacity=(count,capacity)=>Number.isSafeInteger(capacity) && capacity>0 &&
  Number.isSafeInteger(count) && count>=capacity;

export function isFull(row) {
  return atCapacity(row.currentCopyCount,row.finalEffectiveMaxCopyCount ?? row.maxCopyCount);
}

export function validateFull(snapshot) {
  const {date,capturedAt,projects,fullCount,marketTotal,openTotal}=snapshot;
  assert.equal(date,chinaDay(capturedAt));
  assert.equal(snapshot.platform,'binance');
  assert.equal(snapshot.period,period);
  assert(Number.isSafeInteger(marketTotal) && marketTotal>0 && Number.isSafeInteger(openTotal) &&
    openTotal>=0 && marketTotal-openTotal===fullCount,'显示和隐藏满员时的项目总数不符');
  assert(Array.isArray(projects) && projects.length===fullCount,'满员项目数不符');
  const ids=new Set(projects.map(p=>p.id));
  assert.equal(ids.size,projects.length,'满员项目重复');
  for (const p of projects) {
    assert(idOk(p.id) && ids.has(p.traderId) && p.name?.trim(),'满员带单员信息缺失');
    assert(atCapacity(p.count,p.capacity),'项目未满员或人数无效');
    assert([p.aum,p.roi,p.pnl,p.mdd].every(Number.isFinite) && Array.isArray(p.series),'满员项目业绩缺失');
    for (const key of ['winRate','copierPnl']) assert(p[key]===null || Number.isFinite(p[key]));
  }
  return snapshot;
}

export async function collectFull(readPage=queryList,familyFor=familyLookup(),now=Date.now) {
  const deadline=now()+180_000;
  async function page(pageNumber,hideFull=false) {
    assert(now()<deadline,'满员榜采集超时');
    const data=await readPage({days:period,dataType:'COPY_COUNT',pageNumber,hideFull});
    assert(Number.isSafeInteger(data.total) && data.total>=0 && Array.isArray(data.list) &&
      (data.total===0 ? !data.list.length : data.list.length>0 && data.list.length<=data.total),'满员榜分页异常');
    return data;
  }
  // 币安没有“只看满员”开关。两组总数之差用于核对覆盖范围，不设排名或人数门槛。
  const [first,available]=await Promise.all([page(1),page(1,true)]);
  const fullCount=first.total-available.total;
  assert(first.total>0 && fullCount>=0 && !available.list.some(isFull),'隐藏满员后的榜单异常');
  const full=new Map();
  const seen=new Set();
  const openIds=new Set(available.list.map(row=>row.leadPortfolioId));
  for (let n=1; ; n++) {
    const [{list,total},open]=n===1 ? [first,null] : await Promise.all([
      page(n),openIds.size<available.total?page(n,true):null
    ]);
    assert.equal(total,first.total,'采集期间项目总数发生变化');
    if (open) {
      assert.equal(open.total,available.total,'采集期间满员项目数发生变化');
      for (const row of open.list) openIds.add(row.leadPortfolioId);
    }
    const before=seen.size;
    for (const row of list) {
      const id=row.leadPortfolioId;
      assert(idOk(id),'满员榜项目 ID 无效');
      seen.add(id);
      if (isFull(row)) full.set(id,row);
      else full.delete(id);
    }
    if (full.size>=fullCount || seen.size>=total || seen.size===before || list.at(-1).currentCopyCount===0) break;
  }
  assert.equal(full.size,fullCount,'满员项目数与币安筛选结果不符');
  assert([...full.keys()].every(id=>!openIds.has(id)),'满员状态发生变化');
  const capturedAt=new Date(now()).toISOString();
  const projects=[];
  for (const [id,row] of full) {
    assert(now()<deadline,'满员榜采集超时');
    // 只用本次满员的合约项目作分组键，不把同一人的其他项目带入统计。
    const family=await familyFor(id);
    const traderId=family.filter(key=>full.has(key)).sort()[0];
    projects.push({
      id,traderId,name:row.nickname,type:row.portfolioType,start:row.startTime,
      count:row.currentCopyCount,capacity:row.finalEffectiveMaxCopyCount ?? row.maxCopyCount,
      aum:row.aum,...metrics(row,period)
    });
  }
  projects.sort((a,b)=>b.aum-a.aum);
  return validateFull({date:chinaDay(capturedAt),capturedAt,platform:'binance',period,
    marketTotal:first.total,openTotal:available.total,fullCount,projects});
}

export async function refreshFull(dir=fullDir,collect=collectFull,now=Date.now) {
  const date=chinaDay(now());
  const file=join(dir,date+'.json');
  if (existsSync(file)) return;
  const snapshot=validateFull(await collect());
  assert.equal(snapshot.date,date,'满员榜采集跨日，等待下一轮');
  await mkdir(dir,{recursive:true});
  // 先写完整临时文件，再以不覆盖已有记录的方式发布。
  const tmp=file+'.'+crypto.randomUUID()+'.tmp';
  await writeFile(tmp,JSON.stringify(snapshot)+'\n');
  try {
    await link(tmp,file);
  } catch (error) {
    if (error.code==='EEXIST') return;
    throw error;
  } finally {
    await unlink(tmp);
  }
  console.log('已保存',file,new Set(snapshot.projects.map(p=>p.traderId)).size,'位带单员',snapshot.fullCount,'个满员项目');
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) await refreshFull();
