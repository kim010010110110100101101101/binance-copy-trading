import assert from 'node:assert/strict';
import { checkRanks, venues } from './platforms.mjs';

export const scales = {copyAum:'COPY_AUM', aum:'AUM'};
export const periods = [30,7,90,180,365];
export const chinaDay = time => new Date(new Date(time).getTime()+8*3600000).toISOString().slice(0,10);
export const idOk = id => typeof id === 'string' && /^\d{10,25}$/.test(id);

// 昵称可变或重名。固定观察 btc猥琐发育别浪，排除爽翻翻及其关联合约项目。
export const pinnedId = '5367096725678759425';
// 项目榜额外固定 Alpha猎手2026 公域。仅排除爽翻天私域，保留同一人的公域。
export const projectPinnedId = '5152672783936404993';
const excludedProjectId = '5305676723349594113';
const excludedIds = new Set(['5261429206216458753','5341886042656252161']);
export const isExcluded = (id,family) => id===excludedProjectId || family.some(key=>excludedIds.has(key));

export function topTen(list, scale, links, pinned, projectPin) {
  const seen = new Set();
  const traders = [];
  const projects = [];
  const amounts = new Map();
  // 固定项目先占一个名额，选满后再按实际规模排位。
  const candidates = pinned ? [pinned,...list.filter(row=>row.leadPortfolioId!==pinned.leadPortfolioId)] : list;
  let previous = Infinity;
  for (const row of candidates) {
    const id = row.leadPortfolioId;
    assert(idOk(id) && !amounts.has(id), '项目 ID 无效或重复');
    assert(Number.isFinite(row[scale]) && row[scale] >= 0 && row[scale] <= previous, '规模缺失或排序异常');
    if (row!==pinned) previous = row[scale];
    amounts.set(id,row[scale]);
    const family = links.get(id);
    assert(family?.includes(id), '缺少项目关联');
    if (isExcluded(id,family)) {
      assert(row!==pinned, '固定观察项目与排除名单冲突');
      continue;
    }
    projects.push(id);
    if (!family.some(key => seen.has(key))) traders.push(id);
    family.forEach(key => seen.add(key));
    if (traders.length === 10) break;
  }
  assert.equal(traders.length,10,'去重后不足 10 人');
  // 项目榜单独补入指定项目，不改变带单员榜的入选规则。
  const selected = projects.slice(0,10);
  if (projectPin) {
    const id = projectPin.leadPortfolioId;
    const family = links.get(id);
    assert(idOk(id) && family?.includes(id) && !isExcluded(id,family), '项目榜固定项目无效');
    assert(Number.isFinite(projectPin[scale]) && projectPin[scale]>=0, '固定项目规模缺失');
    if (!selected.includes(id)) selected[9]=id;
    amounts.set(id,projectPin[scale]);
  }
  const byScale = (a,b)=>amounts.get(b)-amounts.get(a);
  return {traders:traders.sort(byScale),projects:selected.sort(byScale)};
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
  const {boards,profiles,pinnedId:fixed,projectPinnedId:projectPin} = snapshot.futures;
  if (snapshot.futures.platforms) {
    for (const key of venues) {
      const data=snapshot.futures.platforms[key];
      if (!data && key!=='binance') continue;
      assert(Number.isFinite(Date.parse(data.capturedAt)),key+' 采集时间无效');
      checkRanks(key,data.rows);
    }
  }
  for (const scale of Object.keys(scales)) {
    for (const kind of ['traders','projects']) {
      const ids = boards[scale][kind];
      assert.equal(ids.length,10);
      assert.equal(new Set(ids).size,10);
      if (fixed) assert(ids.includes(fixed), '榜单缺少固定观察项目');
      if (projectPin && kind==='projects') assert(ids.includes(projectPin), '项目榜缺少固定观察项目');
      const seen = new Set();
      let previous = Infinity;
      for (const id of ids) {
        const p = profiles[id];
        assert(idOk(id) && p.name?.trim() && p.links.includes(id) && p.links.every(idOk));
        if (fixed) assert(!p.links.some(key=>excludedIds.has(key)), '榜单含已排除的带单员');
        if (projectPin) assert(id!==excludedProjectId, '榜单含已排除的私域项目');
        assert(Number.isFinite(p[scale]) && p[scale] >= 0 && p[scale] <= previous);
        previous = p[scale];
        if (kind === 'traders') {
          assert(!p.links.some(k=>seen.has(k)), '重复带单员');
          p.links.forEach(k=>seen.add(k));
        }
        assert(Number.isSafeInteger(p.count) && p.count >= 0);
        assert(p.marginBalance==null || Number.isFinite(p.marginBalance), '带单保证金余额无效');
        for (const days of periods) {
          const m = p.windows[days];
          assert(m && ['roi','pnl','mdd'].every(k=>Number.isFinite(m[k])) && Array.isArray(m.series), '业绩周期不全');
        }
      }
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
