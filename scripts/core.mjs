import assert from 'node:assert/strict';

export const markets = ['futures','spot'];
export const scales = {copyAum:'COPY_AUM', aum:'AUM'};
export const periods = [30,7,90,180,365];
export const chinaDay = time => new Date(new Date(time).getTime()+8*3600000).toISOString().slice(0,10);
export const idOk = id => typeof id === 'string' && /^\d{10,25}$/.test(id);

export function topTen(list, scale, links) {
  const seen = new Set();
  const traders = [];
  const projects = [];
  let previous = Infinity;
  for (const row of list) {
    const id = row.leadPortfolioId;
    assert(idOk(id) && !projects.includes(id), '项目 ID 无效或重复');
    assert(Number.isFinite(row[scale]) && row[scale] >= 0 && row[scale] <= previous, '规模缺失或排序异常');
    previous = row[scale];
    projects.push(id);
    const family = links.get(id);
    assert(family?.includes(id), '缺少项目关联');
    if (!family.some(key => seen.has(key))) traders.push(id);
    family.forEach(key => seen.add(key));
    if (traders.length === 10) break;
  }
  assert.equal(traders.length,10,'去重后不足 10 人');
  return {traders,projects:projects.slice(0,10)};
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
  for (const market of markets) {
    const {boards,profiles} = snapshot[market];
    for (const scale of Object.keys(scales)) {
      for (const kind of ['traders','projects']) {
        const ids = boards[scale][kind];
        assert.equal(ids.length,10);
        assert.equal(new Set(ids).size,10);
        const seen = new Set();
        let previous = Infinity;
        for (const id of ids) {
          const p = profiles[id];
          assert(idOk(id) && p.name?.trim() && p.links.includes(id) && p.links.every(idOk));
          assert(Number.isFinite(p[scale]) && p[scale] >= 0 && p[scale] <= previous);
          previous = p[scale];
          if (kind === 'traders') {
            assert(!p.links.some(k=>seen.has(k)), '重复带单员');
            p.links.forEach(k=>seen.add(k));
          }
          assert(Number.isSafeInteger(p.count) && p.count >= 0);
          for (const days of periods) {
            const m = p.windows[days];
            assert(m && ['roi','pnl','mdd'].every(k=>Number.isFinite(m[k])) && Array.isArray(m.series), '业绩周期不全');
          }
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
