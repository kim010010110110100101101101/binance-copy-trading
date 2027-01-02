import assert from 'node:assert/strict';
import { binanceLimit, checkRanks, venues } from './platforms.mjs';

export const periods = [30,7,90,180,365];
export const chinaDay = time => new Date(new Date(time).getTime()+8*3600000).toISOString().slice(0,10);
export const idOk = id => typeof id === 'string' && /^\d{10,25}$/.test(id);

// 昵称可变或重名。固定观察只保留 Alpha猎手2026 公域。
export const projectPinnedId = '5152672783936404993';
const excludedProjectId = '5305676723349594113'; // 爽翻天仅排除私域
const excludedIds = new Set(['5261429206216458753','5341886042656252161']); // 爽翻翻
const formerPinnedId = '5367096725678759425'; // btc猥琐发育别浪
const singlePinFrom = '2027-01-02';

// 采集时使用当前名单，校验历史快照时按当日规则处理。
export function isExcluded(id,family,date) {
  if ((!date || date>=singlePinFrom) && (id===formerPinnedId || family.includes(formerPinnedId))) return true;
  if ((!date || date>='2026-12-31') && id===excludedProjectId) return true;
  return (!date || date>='2026-12-30') && family.some(key=>excludedIds.has(key));
}

// 跨平台总榜按带单员去重，项目榜允许同一人多个项目入选。
export async function activeCandidates(readPage, familyFor, ordersFor) {
  const list = [], marketIds = [], seen = new Set(), families = new Set();
  for (let page=1; ; page++) {
    const rows = await readPage(page);
    const before = seen.size;
    for (const row of rows) {
      const id = row.leadPortfolioId;
      assert(idOk(id), '项目 ID 无效');
      if (seen.has(id)) continue; // 翻页时名次变动可能导致同一项目重复出现。
      seen.add(id);
      const family = await familyFor(id);
      if (isExcluded(id,family)) continue;
      const total = (await ordersFor(id))?.total;
      assert(Number.isSafeInteger(total) && total>=0, id+' 缺少有效的 30 天交易笔数');
      if (!total) continue;
      list.push(row);
      if (!family.some(key=>families.has(key))) {
        marketIds.push(id);
        family.forEach(key=>families.add(key));
      }
      if (marketIds.length===binanceLimit) return {list,pages:page,marketIds};
    }
    assert(seen.size>before, '近 30 天有交易的候选不足 '+binanceLimit+' 个');
  }
}

export function projectBoard(list, links, fixed = new Map()) {
  // 固定项目自然入榜时也只计一次。
  const selected = new Map();
  for (const [id,row] of fixed) {
    const family = links.get(id);
    assert(id===projectPinnedId && row.leadPortfolioId===id && family?.includes(id) && !isExcluded(id,family), '固定项目无效');
    assert(Number.isFinite(row.aum) && row.aum>=0, '固定项目规模缺失');
    selected.set(id,row.aum);
  }
  let previous = Infinity;
  for (const row of list) {
    const id = row.leadPortfolioId;
    assert(idOk(id), '项目 ID 无效');
    assert(Number.isFinite(row.aum) && row.aum >= 0 && row.aum <= previous, '规模缺失或排序异常');
    previous = row.aum;
    const family = links.get(id);
    assert(family?.includes(id), '缺少项目关联');
    if (selected.has(id) || isExcluded(id,family)) continue;
    selected.set(id,row.aum);
    if (selected.size===binanceLimit) break;
  }
  assert.equal(selected.size,binanceLimit,'不足 '+binanceLimit+' 个项目');
  return {projects:[...selected.keys()].sort((a,b)=>selected.get(b)-selected.get(a))};
}

export function metrics(row, days) {
  const result = {};
  for (const key of ['roi','pnl','mdd','copierPnl','winRate','sharpRatio']) {
    const raw = row[key];
    assert(raw == null || Number.isFinite(raw), '业绩字段类型改变 ' + key);
    result[key] = raw ?? null;
  }
  assert(result.roi != null && result.mdd != null && result.pnl != null, '缺少关键业绩数据');
  const chart = row.chartItems || [];
  assert(chart.length <= days+1 && chart.every((p,i) => p.dataType === 'ROI' &&
    Number.isFinite(p.value) && Number.isSafeInteger(p.dateTime) && (!i || p.dateTime > chart[i-1].dateTime)), 'ROI 序列异常');
  result.series = chart.map(p=>[p.dateTime/1000, +p.value.toFixed(4)]);
  return result;
}

export function validate(snapshot) {
  assert.equal(snapshot.date,chinaDay(snapshot.capturedAt));
  assert.deepEqual(Object.keys(snapshot).sort(),['capturedAt','date','futures'],'仅接受合约快照');
  const {boards,profiles,pinnedId:fixed,projectPinnedId:projectPin,minOrders30d} = snapshot.futures;
  if (snapshot.date>=singlePinFrom) {
    assert.equal(fixed,undefined,'旧固定观察席位已取消');
    assert.equal(projectPin,profiles[projectPinnedId] ? projectPinnedId : undefined,'固定观察仅限 Alpha猎手2026 公域');
  }
  // 旧快照没有采集 30 天笔数，按当时的名单归档。
  if (minOrders30d!==undefined) {
    assert.equal(minOrders30d,1);
    for (const p of Object.values(profiles)) {
      const total = p.windows[30]?.orders?.total;
      assert(Number.isSafeInteger(total) && total>=minOrders30d, '近 30 天无交易或笔数缺失');
    }
  }
  if (snapshot.futures.platforms) {
    for (const key of venues) {
      const data=snapshot.futures.platforms[key];
      if (!data && key!=='binance') continue;
      assert(Number.isFinite(Date.parse(data.capturedAt)),key+' 采集时间无效');
      checkRanks(key,data.rows);
      if (key==='binance' && minOrders30d) {
        const seen = new Set();
        for (const r of data.rows) {
          const p=profiles[r.id];
          assert(p, '总榜缺少币安项目交易数据');
          assert(!isExcluded(r.id,p.links,snapshot.date), '总榜含已排除的带单员或项目');
          assert.equal(r.aum,p.aum,'总榜与项目总资产不一致');
          assert(!p.links.some(id=>seen.has(id)), '跨平台总榜重复带单员');
          p.links.forEach(id=>seen.add(id));
        }
      }
    }
  }
  const ids = boards.aum.projects;
  // 2026-12-31 同时上线 20 席和 30 天交易要求，此前快照保留当时的 10 席。
  const limit = snapshot.date<'2026-12-31' ? 10 : binanceLimit;
  assert.equal(ids.length,limit,'币安项目榜不完整');
  assert.equal(new Set(ids).size,limit,'币安项目榜重复');
  if (fixed) assert(ids.includes(fixed), '榜单缺少固定观察项目');
  if (projectPin) assert(ids.includes(projectPin), '项目榜缺少固定观察项目');
  let previous = Infinity;
  for (const id of ids) {
    const p = profiles[id];
    assert(idOk(id) && p.name?.trim() && p.links.includes(id) && p.links.every(idOk));
    assert(!isExcluded(id,p.links,snapshot.date), '榜单含已排除的带单员或项目');
    assert(Number.isFinite(p.aum) && p.aum >= 0 && p.aum <= previous);
    previous = p.aum;
    assert(Number.isSafeInteger(p.count) && p.count >= 0);
    assert(p.marginBalance==null || Number.isFinite(p.marginBalance), '带单保证金余额无效');
    if (p.copyTerms!=null) {
      const {fixedAmountMin,fixedRatioMin,profitSharingRate}=p.copyTerms;
      for (const value of [fixedAmountMin,fixedRatioMin]) {
        assert(value===null || (Number.isFinite(value) && value>=0), '最低跟单金额无效');
      }
      assert(profitSharingRate===null || (Number.isFinite(profitSharingRate) &&
        profitSharingRate>=0 && profitSharingRate<=100), '抽成比例无效');
    }
    for (const days of periods) {
      const m = p.windows[days];
      assert(m && ['roi','pnl','mdd'].every(k=>Number.isFinite(m[k])) && Array.isArray(m.series), '业绩周期不全');
    }
  }
  return snapshot;
}

export function archive(dates) {
  const days = [...new Set(dates)].sort();
  const months = {};
  for (const date of days) {
    assert(/^\d{4}-\d\d-\d\d$/.test(date) && new Date(date).toISOString().slice(0,10) === date);
    months[date.slice(0,7)] = date;
  }
  return {latest:days.at(-1), days, months};
}
