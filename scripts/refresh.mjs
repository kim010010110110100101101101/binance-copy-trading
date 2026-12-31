import { mkdir, readFile, writeFile, rename, readdir } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { periods, scales, chinaDay, metrics, topTen, validate, idOk, pinnedId, projectPinnedId, isExcluded } from './core.mjs';
import { collectSupplements } from './style-source.mjs';
import { binanceRanks, otherRanks } from './platforms.mjs';

const root = 'https://www.binance.com/bapi/futures/v1/friendly/future/';
const leaderboard = 'copy-trade/home-page/query-list';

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

async function query(dataType,days,nickname='') {
  const {list} = await request(leaderboard,{
    pageNumber:1,pageSize:20,timeRange:days+'D',dataType,order:'DESC',
    portfolioType:'ALL',useAiRecommended:false,favoriteOnly:false,hideFull:false,nickname,userAsset:0
  });
  assert(Array.isArray(list) && (nickname || list.length >= 10), '榜单不完整');
  return list;
}

async function queryPinned(id) {
  // 名单外的项目需要单独查询。用当前昵称搜索，每个周期均校验项目 ID。
  const detail = await request('copy-trade/lead-portfolio/detail?portfolioId='+id);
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
  const fixed = new Map();
  for (const id of [pinnedId,projectPinnedId]) fixed.set(id,await queryPinned(id));
  const pinned = fixed.get(pinnedId);
  const projectPin = fixed.get(projectPinnedId);
  async function familyFor(id) {
    assert(idOk(id));
    if (!links.has(id)) {
      // 币安合约详情使用共用关联接口，仅保留合约项目 ID。
      const related = await request('spot-copy-trade/common/spot-futures-last-lead?portfolioId='+id);
      const family = Object.entries(related)
        .filter(([key,v])=>key.startsWith('futures') && key.endsWith('LPId') && v)
        .map(([,v])=>v).sort();
      assert(family.includes(id) && family.every(idOk), '币安关联项目不完整 '+id);
      for (const key of family) links.set(key,family);
    }
    return links.get(id);
  }
  await familyFor(projectPinnedId);
  await familyFor(pinnedId);
  for (const [scale,dataType] of Object.entries(scales)) {
    const list = await query(dataType,30);
    // 只查询到第十位入选的不同带单员。关联来自币安详情页的项目切换列表。
    const leaders = new Set();
    for (const {leadPortfolioId:id} of list) {
      const family = await familyFor(id);
      if (!isExcluded(id,family)) leaders.add(family[0]);
      if (leaders.size === 10) break;
    }
    const board = boards[scale] = topTen(list,scale,links,pinned,projectPin);
    // 跨平台榜保留排除规则，按跟单资金选满十人，不预留固定观察席位。
    if (scale==='copyAum') marketIds=topTen(list,scale,links).traders;
    const needed = [...new Set([...board.traders,...board.projects,...marketIds])].filter(id=>!profiles[id]);
    for (const id of needed) {
      const row = fixed.get(id) ?? list.find(item=>item.leadPortfolioId===id);
      profiles[id] = {
        name:row.nickname, type:row.portfolioType, links:links.get(id), start:row.startTime,
        count:row.currentCopyCount, capacity:row.finalEffectiveMaxCopyCount || row.maxCopyCount,
        copyAum:row.copyAum, aum:row.aum, windows:fixed.get(id)?.windows ?? {30:metrics(row,30)}
      };
    }
    const remaining = needed.filter(id=>!fixed.has(id));
    if (remaining.length) {
      for (const days of periods.slice(1)) {
        const rows = await query(dataType,days);
        for (const id of remaining) {
          const row = rows.find(item=>item.leadPortfolioId===id);
          assert(row, id+' 缺少 '+days+' 天数据');
          profiles[id].windows[days] = metrics(row,days);
        }
      }
    }
    console.log('futures',scale,board.traders.map(id=>profiles[id].name).join(' | '));
  }
  const details = new Map([...fixed].map(([id,row])=>[id,row.detail]));
  const futures = {profiles,boards,pinnedId,projectPinnedId};
  const capturedAt = await collectSupplements(profiles,details);
  return {futures,capturedAt,marketIds};
}

await mkdir('docs/data/days',{recursive:true});
const lastFile=(await readdir('docs/data/days')).filter(f=>/^\d{4}-\d\d-\d\d\.json$/.test(f)).sort().at(-1);
const previous=lastFile ? JSON.parse(await readFile('docs/data/days/'+lastFile,'utf8')).futures.platforms : undefined;
const [{futures,capturedAt,marketIds},others] = await Promise.all([collectFutures(),otherRanks(previous)]);
futures.platforms={binance:{capturedAt,rows:binanceRanks(marketIds,futures.profiles)},...others};
const date = chinaDay(capturedAt);
const snapshot = validate({date,futures,capturedAt});
const path = 'docs/data/days/' + date + '.json';
await writeFile(path+'.tmp', JSON.stringify(snapshot)+'\n');
await rename(path+'.tmp',path);
console.log('已保存',path);
