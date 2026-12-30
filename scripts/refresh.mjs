import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { periods, scales, chinaDay, metrics, topTen, validate, idOk, pinnedId, isExcluded } from './core.mjs';
import { collectStyle } from './style-source.mjs';

const root = 'https://www.binance.com/bapi/futures/v1/friendly/future/';
const leaderboard = 'copy-trade/home-page/query-list';
const date = chinaDay(Date.now());
const path = 'docs/data/days/' + date + '.json';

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

async function collectFutures() {
  const links = new Map();
  const profiles = {};
  const boards = {};
  // 名单外的项目需要单独查询。用当前昵称搜索，每个周期均校验项目 ID。
  const detail = await request('copy-trade/lead-portfolio/detail?portfolioId='+pinnedId);
  assert(detail.leadPortfolioId===pinnedId && detail.nickname?.trim(), '固定观察项目详情不可用');
  const pinnedWindows = {};
  let pinned;
  for (const days of periods) {
    const rows = await query(scales.copyAum,days,detail.nickname);
    const row = rows.find(item=>item.leadPortfolioId===pinnedId);
    assert(row, pinnedId+' 缺少 '+days+' 天数据');
    if (days===30) pinned = row;
    pinnedWindows[days] = metrics(row,days);
  }
  for (const [scale,dataType] of Object.entries(scales)) {
    const list = await query(dataType,30);
    // 只查询到第十位入选的不同带单员。关联来自币安详情页的项目切换列表。
    const leaders = new Set();
    for (const {leadPortfolioId:id} of [pinned,...list]) {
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
      const family = links.get(id);
      if (!isExcluded(family)) leaders.add(family[0]);
      if (leaders.size === 10) break;
    }
    const board = boards[scale] = topTen(list,scale,links,pinned);
    const needed = [...new Set([...board.traders,...board.projects])].filter(id=>!profiles[id]);
    for (const id of needed) {
      const row = id===pinnedId ? pinned : list.find(item=>item.leadPortfolioId===id);
      profiles[id] = {
        name:row.nickname, type:row.portfolioType, links:links.get(id), start:row.startTime,
        count:row.currentCopyCount, capacity:row.finalEffectiveMaxCopyCount || row.maxCopyCount,
        copyAum:row.copyAum, aum:row.aum, windows:id===pinnedId ? pinnedWindows : {30:metrics(row,30)}
      };
    }
    const remaining = needed.filter(id=>id!==pinnedId);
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
  return {profiles,boards,pinnedId};
}

async function hasEveningSnapshot() {
  if (!existsSync(path)) return false;
  const current = validate(JSON.parse(await readFile(path,'utf8')));
  return current.date===date && Date.parse(current.capturedAt)>=Date.parse(date+'T21:17:00+08:00');
}
if (process.argv.includes('--if-missing') && await hasEveningSnapshot()) {
  console.log('已有当日记录',date);
} else {
  const snapshot = {date, futures:await collectFutures()};
  await collectStyle(snapshot.futures.profiles);
  snapshot.capturedAt = new Date().toISOString();
  validate(snapshot);
  await mkdir('docs/data/days',{recursive:true});
  await writeFile(path+'.tmp', JSON.stringify(snapshot)+'\n');
  await rename(path+'.tmp',path);
  console.log('已保存',path);
}
