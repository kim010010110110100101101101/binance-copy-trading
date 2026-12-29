import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { archive, chinaDay, topTen, validate, metrics, idOk } from '../scripts/core.mjs';
const read = f=>JSON.parse(readFileSync('docs/data/'+f+'.json'));
const index = read('index');

test('北京时间跨月及同日更新，按当月最后一份有效快照归档',()=>{
  assert.equal(chinaDay('2026-12-31T16:00:00Z'),'2027-01-01');
  const a = archive(['2026-12-30','2027-01-01','2026-12-15','2027-01-01']);
  assert.equal(a.days.length,3);
  assert.deepEqual(a.months,{'2026-12':'2026-12-30','2027-01':'2027-01-01'});
  assert.throws(()=>archive(['2027-02-31']));
});

test('用平台关联去重，同名不同人保留，项目榜保留重复带单员',()=>{
  const rows = Array.from({length:11},(_,i)=>({leadPortfolioId:String(10000000000+i),nickname:'相同',aum:20-i}));
  const ids = rows.map(p=>p.leadPortfolioId);
  const links = new Map(ids.map((id,i)=>[id,i<2?ids.slice(0,2):[id]]));
  const result = topTen(rows,'aum',links);
  assert.deepEqual(result.projects,ids.slice(0,10));
  assert.deepEqual(result.traders,[ids[0],...ids.slice(2)]);
  assert.throws(()=>topTen(rows.slice(0,10),'aum',links));
  assert.throws(()=>topTen(rows.toReversed(),'aum',links));
});

test('缺失值与零区分，金额和百分比沿用币安数值',()=>{
  const value = metrics({pnl:0,roi:-0.21,mdd:3},7);
  assert.equal(value.winRate,null);
  assert.equal(value.pnl,0);
  assert.equal(value.roi,-0.21);
  assert.throws(()=>metrics({roi:0},7));
});

test('实时快照严格校验，拒绝部分成功',()=>{
  const data=validate(read('days/'+index.latest));
  assert.throws(()=>validate({...data,spot:{}}),/仅接受合约快照/);
  const p=Object.values(data.futures.profiles)[0];
  delete p.windows[365];
  assert.throws(()=>validate(data));
});

test('月榜与日榜一致，保留未截断的项目 ID',()=>{
  for (const [month,date] of Object.entries(index.months)) {
    const summary = read('months/'+month);
    const snap = read('days/'+date);
    assert.equal(summary.date,date);
    assert(!('spot' in summary));
    for (const scale of ['aum','copyAum']) {
      assert.deepEqual(summary.futures[scale].map(row=>row.id),snap.futures.boards[scale].traders);
    }
  }
});

test('个人历史索引与原始榜单的数据和月份对齐',()=>{
  const history=read('history/monthly');
  assert.deepEqual(history.map(p=>p.date),Object.values(index.months));
  for (const entry of history) {
    const month=entry.date.slice(0,7);
    const days=read('history/'+month);
    assert.deepEqual(days.map(p=>p.date),index.days.filter(day=>day.startsWith(month)));
    assert.deepEqual(days.at(-1),entry);
    const source=read('days/'+entry.date);
    assert(days.every(day=>day.futures && !('spot' in day)));
    assert.deepEqual(entry.futures.boards,source.futures.boards);
    for (const [id,p] of Object.entries(entry.futures.profiles)) {
      const {links,count,copyAum,aum}=source.futures.profiles[id];
      assert.deepEqual(p,{links,count,copyAum,aum});
    }
  }
});

test('离线页内嵌完整的最新快照，无外部脚本或样式依赖',()=>{
  const html=readFileSync('docs/offline.html','utf8');
  assert.doesNotMatch(html,/<script src=|<link rel="stylesheet"/);
  const json=html.match(/<script>window\.embedded=(.+)\n;/)?.[1];
  assert.deepEqual(JSON.parse(json),read('days/'+index.latest));
});

test('独立人工标签使用项目 ID 并原样进入离线版',()=>{
  const tags=JSON.parse(readFileSync('docs/manual/martingale.json','utf8'));
  assert(tags && !Array.isArray(tags) && typeof tags==='object');
  for (const [id,record] of Object.entries(tags)) {
    assert(idOk(id));
    assert(['马丁','疑似马丁'].includes(record.label));
    assert(record.name.trim() && record.note.trim());
    assert.equal(new Date(record.reviewed).toISOString().slice(0,10),record.reviewed);
  }
  const html=readFileSync('docs/offline.html','utf8');
  assert.deepEqual(JSON.parse(html.match(/window\.manualTags=(.+);\n/)?.[1]),tags);
  for (const p of Object.values(read('days/'+index.latest).futures.profiles)) {
    assert(!('label' in p || 'martingale' in p));
  }
});
