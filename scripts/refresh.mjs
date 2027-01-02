import { mkdir, readFile, writeFile, rename, readdir } from 'node:fs/promises';
import { request, queryList, familyLookup } from './binance.mjs';
import { refreshFull } from './full.mjs';
import assert from 'node:assert/strict';
import { periods, chinaDay, metrics, projectBoard, validate, projectPinnedId, activeCandidates } from './core.mjs';
import { collectSupplements, orderStats } from './style-source.mjs';
import { binanceLimit, binanceRanks, refreshOkx } from './platforms.mjs';

async function query(days,nickname='',pageNumber=1) {
  const {list} = await queryList({days,nickname,pageNumber});
  assert(Array.isArray(list) && (nickname || pageNumber>1 || list.length >= binanceLimit), '榜单不完整');
  return list;
}

async function queryPinned(id) {
  // 名单外的项目需要单独查询。用当前昵称搜索，每个周期均校验项目 ID。
  const detail = await request('friendly/future/copy-trade/lead-portfolio/detail?portfolioId='+id);
  assert(detail.leadPortfolioId===id && detail.nickname?.trim(), '固定观察项目详情不可用 '+id);
  const windows = {};
  let pinned;
  for (const days of periods) {
    const rows = await query(days,detail.nickname);
    const row = rows.find(item=>item.leadPortfolioId===id);
    assert(row, id+' 缺少 '+days+' 天数据');
    if (days===30) pinned = row;
    windows[days] = metrics(row,days);
  }
  return {...pinned,windows,detail};
}

async function collectFutures() {
  const links = new Map();
  const profiles = {};
  // 榜单接口不含交易笔数。固定席位和自然入榜项目共用本次抓取的 30D 数据。
  const orders = new Map();
  async function ordersFor(id) {
    if (!orders.has(id)) {
      const data = await request('public/future/copy-trade/lead-portfolio/performance?portfolioId='+id+'&timeRange=30D');
      const stats = orderStats(data,30);
      assert(stats, id+' 缺少有效的 30 天交易笔数');
      orders.set(id,stats);
      if (stats.total===0) console.log('近 30 天无交易，跳过项目',id);
    }
    return orders.get(id);
  }
  const fixed = new Map();
  if ((await ordersFor(projectPinnedId)).total>0) {
    fixed.set(projectPinnedId,await queryPinned(projectPinnedId));
  }
  const familyFor=familyLookup(links);
  for (const id of fixed.keys()) await familyFor(id);
  const {list,pages,marketIds} = await activeCandidates(page=>query(30,'',page),familyFor,ordersFor);
  const boards = {aum:projectBoard(list,links,fixed)};
  const needed = [...new Set([...boards.aum.projects,...marketIds])];
  for (const id of needed) {
    const row = fixed.get(id) ?? list.find(item=>item.leadPortfolioId===id);
    profiles[id] = {
      name:row.nickname, type:row.portfolioType, links:links.get(id), start:row.startTime,
      count:row.currentCopyCount, capacity:row.finalEffectiveMaxCopyCount || row.maxCopyCount,
      aum:row.aum, windows:fixed.get(id)?.windows ?? {30:metrics(row,30)}
    };
    profiles[id].windows[30].orders = orders.get(id);
  }
  const remaining = needed.filter(id=>!fixed.has(id));
  for (const days of periods.slice(1)) {
    const rows = [];
    for (let page=1;page<=pages;page++) rows.push(...await query(days,'',page));
    for (const id of remaining) {
      const row = rows.find(item=>item.leadPortfolioId===id);
      assert(row, id+' 缺少 '+days+' 天数据');
      profiles[id].windows[days] = metrics(row,days);
    }
  }
  console.log('币安项目总资产榜',boards.aum.projects.map(id=>profiles[id].name).join(' | '));
  const details = new Map([...fixed].map(([id,row])=>[id,row.detail]));
  const futures = {profiles,boards,minOrders30d:1};
  if (fixed.has(projectPinnedId)) futures.projectPinnedId=projectPinnedId;
  const capturedAt = await collectSupplements(profiles,details);
  return {futures,capturedAt,marketIds};
}

await mkdir('docs/data/days',{recursive:true});
const lastFile=(await readdir('docs/data/days')).filter(f=>/^\d{4}-\d\d-\d\d\.json$/.test(f)).sort().at(-1);
const previous=lastFile ? JSON.parse(await readFile('docs/data/days/'+lastFile,'utf8')).futures.platforms : undefined;
const [{futures,capturedAt,marketIds},okx] = await Promise.all([collectFutures(),refreshOkx(previous?.okx)]);
futures.platforms={binance:{capturedAt,rows:binanceRanks(marketIds,futures.profiles)},okx};
const date = chinaDay(capturedAt);
const snapshot = validate({date,futures,capturedAt});
const path = 'docs/data/days/' + date + '.json';
await writeFile(path+'.tmp', JSON.stringify(snapshot)+'\n');
await rename(path+'.tmp',path);
console.log('已保存',path);

// 满员榜按北京时间单独归档，失败不影响小时榜，下一轮自动重试。
try {
  await refreshFull();
} catch (error) {
  console.warn('币安满员榜采集失败，保留上次记录',error.message);
}
