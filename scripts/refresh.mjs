import { mkdir, readFile, writeFile, rename, readdir } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { periods, scales, chinaDay, metrics, projectBoard, validate, idOk, pinnedId, projectPinnedId, activeCandidates } from './core.mjs';
import { collectSupplements, orderStats } from './style-source.mjs';
import { binanceRanks, refreshOkx } from './platforms.mjs';

const root = 'https://www.binance.com/bapi/futures/v1/';
const leaderboard = 'friendly/future/copy-trade/home-page/query-list';

async function request(endpoint, body) {
  for (let n=0; n<3; n++) {
    try {
      const r = await fetch(root + endpoint, {
        signal: AbortSignal.timeout(22000),
        ...(body && {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
      });
      if (r.status !== 200) throw new Error('HTTP ' + r.status);
      const json = await r.json();
      if (json.code !== '000000' || !json.success || !json.data) throw new Error('Binance ' + json.code + ' ' + json.message);
      return json.data;
    } catch (error) {
      console.warn(endpoint, error.message, error.cause?.message ?? '');
      if (n === 2 || /HTTP (403|451)/.test(error.message)) throw error;
      await wait(3000 * (n+1));
    }
  }
}

async function query(dataType,days,nickname='',pageNumber=1) {
  const {list} = await request(leaderboard,{
    pageNumber,pageSize:20,timeRange:days+'D',dataType,order:'DESC',
    portfolioType:'ALL',useAiRecommended:false,favoriteOnly:false,hideFull:false,nickname,userAsset:0
  });
  assert(Array.isArray(list) && (nickname || pageNumber>1 || list.length >= 10), '榜单不完整');
  return list;
}

async function queryPinned(id) {
  // 名单外的项目需要单独查询。用当前昵称搜索，每个周期均校验项目 ID。
  const detail = await request('friendly/future/copy-trade/lead-portfolio/detail?portfolioId='+id);
  assert(detail.leadPortfolioId===id && detail.nickname?.trim(), '固定观察项目详情不可用 '+id);
  const windows = {};
  let pinned;
  for (const days of periods) {
    const rows = await query(scales.copyAum,days,detail.nickname);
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
  const boards = {};
  let marketIds;
  // 榜单接口不含交易笔数。固定席位和两种规模共用本次抓取的同一份 30D 数据。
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
  for (const id of [pinnedId,projectPinnedId]) {
    if ((await ordersFor(id)).total>0) fixed.set(id,await queryPinned(id));
  }
  async function familyFor(id) {
    assert(idOk(id));
    if (!links.has(id)) {
      // 币安合约详情使用共用关联接口，仅保留合约项目 ID。
      const related = await request('friendly/future/spot-copy-trade/common/spot-futures-last-lead?portfolioId='+id);
      const family = Object.entries(related)
        .filter(([key,v])=>key.startsWith('futures') && key.endsWith('LPId') && v)
        .map(([,v])=>v).sort();
      assert(family.includes(id) && family.every(idOk), '币安关联项目不完整 '+id);
      for (const key of family) links.set(key,family);
    }
    return links.get(id);
  }
  for (const id of fixed.keys()) await familyFor(id);
  for (const [scale,dataType] of Object.entries(scales)) {
    const candidates = await activeCandidates(page=>query(dataType,30,'',page),familyFor,ordersFor,scale==='copyAum');
    const {list,pages} = candidates;
    const board = boards[scale] = projectBoard(list,scale,links,fixed);
    if (scale==='copyAum') marketIds=candidates.marketIds;
    const needed = [...new Set([...board.projects,...candidates.marketIds])].filter(id=>!profiles[id]);
    for (const id of needed) {
      const row = fixed.get(id) ?? list.find(item=>item.leadPortfolioId===id);
      profiles[id] = {
        name:row.nickname, type:row.portfolioType, links:links.get(id), start:row.startTime,
        count:row.currentCopyCount, capacity:row.finalEffectiveMaxCopyCount || row.maxCopyCount,
        copyAum:row.copyAum, aum:row.aum, windows:fixed.get(id)?.windows ?? {30:metrics(row,30)}
      };
      profiles[id].windows[30].orders = orders.get(id);
    }
    const remaining = needed.filter(id=>!fixed.has(id));
    if (remaining.length) {
      for (const days of periods.slice(1)) {
        const rows = [];
        for (let page=1;page<=pages;page++) rows.push(...await query(dataType,days,'',page));
        for (const id of remaining) {
          const row = rows.find(item=>item.leadPortfolioId===id);
          assert(row, id+' 缺少 '+days+' 天数据');
          profiles[id].windows[days] = metrics(row,days);
        }
      }
    }
    console.log('币安项目榜',scale,board.projects.map(id=>profiles[id].name).join(' | '));
  }
  const details = new Map([...fixed].map(([id,row])=>[id,row.detail]));
  const futures = {profiles,boards,minOrders30d:1};
  if (fixed.has(pinnedId)) futures.pinnedId=pinnedId;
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
