import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { archive, chinaDay, activeCandidates, projectBoard, validate, metrics, idOk, projectPinnedId } from '../scripts/core.mjs';
const read = f=>JSON.parse(readFileSync('docs/data/'+f+'.json'));
const index = read('index');
const formerPinnedId='5367096725678759425';

test('轻量日期索引记录最新采集时间，同日多次更新也可识别',()=>{
  assert.equal(index.capturedAt,read('days/'+index.latest).capturedAt);
  assert(Number.isFinite(Date.parse(index.capturedAt)));
});

test('北京时间跨月及同日更新，按当月最后一份有效快照归档',()=>{
  assert.equal(chinaDay('2026-12-31T16:00:00Z'),'2027-01-01');
  const a = archive(['2026-12-30','2027-01-01','2026-12-15','2027-01-01']);
  assert.equal(a.days.length,3);
  assert.deepEqual(a.months,{'2026-12':'2026-12-30','2027-01':'2027-01-01'});
  assert.throws(()=>archive(['2027-02-31']));
});

test('只生成项目榜，同名及同一带单员的不同项目均独立排名',()=>{
  const rows = Array.from({length:21},(_,i)=>({leadPortfolioId:String(10000000000+i),nickname:'相同',aum:30-i}));
  const ids = rows.map(p=>p.leadPortfolioId);
  const links = new Map(ids.map((id,i)=>[id,i<2?ids.slice(0,2):[id]]));
  assert.deepEqual(projectBoard(rows,links),{projects:ids.slice(0,20)});
  assert.throws(()=>projectBoard(rows.slice(0,19),links));
  assert.throws(()=>projectBoard(rows.toReversed(),links));
});

test('固定项目即使在规模榜外也入选，排除项目及关联项目不占名额',()=>{
  const pinnedId=projectPinnedId;
  const pinned={leadPortfolioId:pinnedId,aum:1};
  const excluded='5261429206216458753';
  const rows=Array.from({length:23},(_,i)=>({leadPortfolioId:String(10000000000+i),aum:30-i}));
  rows[1].leadPortfolioId=excluded;
  const ids=rows.map(r=>r.leadPortfolioId);
  const links=new Map([...ids,pinnedId].map(id=>[id,[id]]));
  for (const pair of [ids.slice(1,3),ids.slice(3,5)]) {
    for (const id of pair) links.set(id,pair);
  }
  const fixed=new Map([[pinnedId,pinned]]);
  const board=projectBoard(rows,links,fixed);
  assert.deepEqual(board.projects,[ids[0],...ids.slice(3,21),pinnedId]);
  assert.throws(()=>projectBoard(rows.slice(0,20),links,fixed),/不足 20 个项目/);
  // 已在币安榜内时只计一次，名次随规模变化。
  pinned.aum=26.5;
  const ranked=projectBoard(rows.toSpliced(4,0,pinned),links,fixed);
  assert.deepEqual(ranked.projects,board.projects.filter(id=>id!==pinnedId).toSpliced(2,0,pinnedId));
});

test('剔除 btc猥琐发育别浪及关联项目，两榜补位，只有 Alpha猎手2026 公域可固定',async()=>{
  const priv='5305676723349594113', pub='5170016259600335617';
  const related='10000000099';
  const ids=[formerPinnedId,related,priv,pub,...Array.from({length:19},(_,i)=>String(10000000000+i))];
  const rows=ids.map((leadPortfolioId,i)=>({leadPortfolioId,aum:100-i}));
  const links=new Map([...ids,projectPinnedId].map(id=>[id,[id]]));
  for (const id of [formerPinnedId,related]) links.set(id,[formerPinnedId,related]);
  for (const id of [priv,pub]) links.set(id,[priv,pub]);
  const found=await activeCandidates(()=>rows,id=>links.get(id),()=>({total:1}));
  assert.deepEqual(found.marketIds,ids.slice(3));
  assert.deepEqual(projectBoard(found.list,links).projects,ids.slice(3));
  const hunter={leadPortfolioId:projectPinnedId,aum:2};
  const fixed=new Map([[projectPinnedId,hunter]]);
  const board=projectBoard(rows,links,fixed);
  assert.deepEqual(board.projects,[...ids.slice(3,-1),projectPinnedId]);
  for (const i of [0,3]) {
    assert.throws(()=>projectBoard(rows,links,new Map([[ids[i],rows[i]]])),/固定项目无效/);
  }
});

test('旧快照保留当日固定席位，新快照拒绝旧席位和总榜关联项目',()=>{
  const old=validate(read('days/2027-01-01'));
  assert.equal(old.futures.pinnedId,formerPinnedId);
  assert.equal(old.futures.projectPinnedId,projectPinnedId);
  const data=read('days/'+index.latest);
  data.futures.pinnedId=formerPinnedId;
  assert.throws(()=>validate(data),/旧固定观察席位/);
  delete data.futures.pinnedId;
  const marketId=data.futures.platforms.binance.rows[0].id;
  data.futures.profiles[marketId].links.push(formerPinnedId);
  assert.throws(()=>validate(data),/总榜含已排除/);
});

test('按 30 天笔数筛选，零收益有交易仍入选，关联项目可补位，翻页重复只计一次',async()=>{
  const rows=Array.from({length:23},(_,i)=>({
    leadPortfolioId:String(10000000000+i),aum:100-i,roi:0,winRate:0
  }));
  const ids=rows.map(r=>r.leadPortfolioId);
  const links=new Map(ids.map(id=>[id,[id]]));
  for (const id of ids.slice(0,3)) links.set(id,ids.slice(0,3));
  const pages=[rows.slice(0,20),rows.slice(19)];
  const inactive=new Set([ids[0],ids[5]]);
  const collect=()=>activeCandidates(n=>pages[n-1]||[],id=>links.get(id),
    id=>({won:0,total:inactive.has(id)?0:1}));
  const found=await collect();
  assert.equal(found.pages,2);
  const board=projectBoard(found.list,links);
  assert.deepEqual(board.projects,[...ids.slice(1,5),...ids.slice(6,22)]);
  assert.deepEqual(found.marketIds,[ids[1],ids[3],ids[4],...ids.slice(6)]);
  inactive.clear();
  assert.equal((await collect()).pages,2); // 还需为总榜补齐 20 位不同的带单员
  assert.equal(projectBoard((await collect()).list,links).projects[0],ids[0]);
  await assert.rejects(activeCandidates(()=>pages[0],id=>links.get(id),()=>({total:0})),/不足 20 个/);
  await assert.rejects(activeCandidates(()=>pages[0],id=>links.get(id),()=>null),/交易笔数/);
});

test('币安项目榜扩至 20 席，旧快照保留 10 席，新榜缺项和重复均报错',()=>{
  for (const day of ['2026-12-29','2026-12-30']) {
    assert.equal(validate(read('days/'+day)).futures.boards.aum.projects.length,10);
  }
  const data=validate(read('days/'+index.latest));
  const ids=data.futures.boards.aum.projects;
  assert.equal(ids.length,20);
  ids[19]=ids[18];
  assert.throws(()=>validate(data),/项目榜重复/);
  for (const length of [19,10]) {
    ids.length=length;
    assert.throws(()=>validate(data),/项目榜不完整/);
  }
});

test('项目榜和跨平台总榜的币安项目都需有近 30 天交易，缺失和零笔均不能通过校验',()=>{
  const data=read('days/'+index.latest);
  const {profiles,boards,platforms,minOrders30d}=data.futures;
  assert.equal(minOrders30d,1);
  const marketIds=platforms.binance.rows.map(r=>r.id);
  const ids=[...marketIds,...boards.aum.projects];
  for (const id of ids) assert(profiles[id].windows[30].orders.total>=1);
  const m=profiles[marketIds[0]].windows[30];
  m.orders={total:0,won:0};
  assert.throws(()=>validate(data),/近 30 天/);
  delete m.orders;
  assert.throws(()=>validate(data),/近 30 天/);
});

test('项目榜仅按项目总资产排名并执行观察名单规则',()=>{
  const data=read('days/'+index.latest);
  const {profiles,boards}=data.futures;
  assert.equal(projectPinnedId,'5152672783936404993');
  assert.equal(data.futures.pinnedId,undefined);
  assert.equal(data.futures.projectPinnedId,profiles[projectPinnedId] && projectPinnedId);
  if (profiles[projectPinnedId]) assert.equal(profiles[projectPinnedId].type,'PUBLIC');
  assert(!profiles['5305676723349594113']);
  assert(!profiles['5261429206216458753']);
  assert.deepEqual(Object.keys(boards),['aum']);
  assert.deepEqual(Object.keys(boards.aum),['projects']);
  const ids=boards.aum.projects;
  assert.equal(ids.includes(projectPinnedId),!!profiles[projectPinnedId]);
  assert(!Object.values(profiles).some(p=>p.links.includes(formerPinnedId)));
  assert(!ids.some(id=>profiles[id].links.includes('5261429206216458753')));
  assert(ids.every((id,i)=>!i || profiles[ids[i-1]].aum>=profiles[id].aum));
  for (const p of Object.values(profiles)) assert(!('copyAum' in p));
  profiles[boards.aum.projects[0]].links.push('5341886042656252161');
  assert.throws(()=>validate(data),/已排除/);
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
  const p=data.futures.profiles[data.futures.boards.aum.projects[0]];
  delete p.windows[365];
  assert.throws(()=>validate(data));
});

test('月榜与日榜一致，保留未截断的项目 ID',()=>{
  for (const [month,date] of Object.entries(index.months)) {
    const summary = read('months/'+month);
    const snap = read('days/'+date);
    assert.equal(summary.date,date);
    assert(!('spot' in summary));
    assert.deepEqual(Object.keys(summary.futures),['aum']);
    assert.deepEqual(summary.futures.aum.map(row=>row.id),snap.futures.boards.aum.projects);
    for (const row of summary.futures.aum) {
      assert.equal(row.amount,snap.futures.profiles[row.id].aum);
      assert.deepEqual(row.copyTerms,snap.futures.profiles[row.id].copyTerms);
    }
  }
});

test('项目历史索引与原始榜单的数据和月份对齐',()=>{
  const history=read('history/monthly');
  assert.deepEqual(history.map(p=>p.date),Object.values(index.months));
  for (const entry of history) {
    const month=entry.date.slice(0,7);
    const days=read('history/'+month);
    assert.deepEqual(days.map(p=>p.date),index.days.filter(day=>day.startsWith(month)));
    assert.deepEqual(days.at(-1),entry);
    for (const day of days) {
      const {boards,profiles}=read('days/'+day.date).futures;
      const {projects}=boards.aum;
      const ids=new Set(projects);
      assert.deepEqual(day.futures.boards,{aum:{projects}});
      assert.deepEqual(new Set(Object.keys(day.futures.profiles)),ids);
      for (const id of ids) {
        const {count,aum,marginBalance}=profiles[id];
        const expected={count,aum};
        if (marginBalance!==undefined) expected.marginBalance=marginBalance;
        assert.deepEqual(day.futures.profiles[id],expected);
      }
    }
  }
});

test('离线页内嵌完整的最新快照，无外部脚本或样式依赖',()=>{
  const html=readFileSync('docs/offline.html','utf8');
  assert.doesNotMatch(html,/copyAum|跟单者总资产|id="scale"/);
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
