import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { archive, chinaDay, activeCandidates, projectBoard, validate, metrics, idOk, pinnedId, projectPinnedId } from '../scripts/core.mjs';
const read = f=>JSON.parse(readFileSync('docs/data/'+f+'.json'));
const index = read('index');

test('北京时间跨月及同日更新，按当月最后一份有效快照归档',()=>{
  assert.equal(chinaDay('2026-12-31T16:00:00Z'),'2027-01-01');
  const a = archive(['2026-12-30','2027-01-01','2026-12-15','2027-01-01']);
  assert.equal(a.days.length,3);
  assert.deepEqual(a.months,{'2026-12':'2026-12-30','2027-01':'2027-01-01'});
  assert.throws(()=>archive(['2027-02-31']));
});

test('只生成项目榜，同名及同一带单员的不同项目均独立排名',()=>{
  const rows = Array.from({length:11},(_,i)=>({leadPortfolioId:String(10000000000+i),nickname:'相同',aum:20-i}));
  const ids = rows.map(p=>p.leadPortfolioId);
  const links = new Map(ids.map((id,i)=>[id,i<2?ids.slice(0,2):[id]]));
  assert.deepEqual(projectBoard(rows.slice(0,10),'aum',links),{projects:ids.slice(0,10)});
  assert.throws(()=>projectBoard(rows.slice(0,9),'aum',links));
  assert.throws(()=>projectBoard(rows.toReversed(),'aum',links));
});

test('固定项目即使在规模榜外也入选，排除项目及关联项目不占名额',()=>{
  const pinned={leadPortfolioId:pinnedId,aum:1};
  const excluded='5261429206216458753';
  const rows=Array.from({length:13},(_,i)=>({leadPortfolioId:String(10000000000+i),aum:20-i}));
  rows[1].leadPortfolioId=excluded;
  const ids=rows.map(r=>r.leadPortfolioId);
  const links=new Map([...ids,pinnedId].map(id=>[id,[id]]));
  for (const pair of [ids.slice(1,3),ids.slice(3,5)]) {
    for (const id of pair) links.set(id,pair);
  }
  const fixed=new Map([[pinnedId,pinned]]);
  const board=projectBoard(rows,'aum',links,fixed);
  assert.deepEqual(board.projects,[ids[0],...ids.slice(3,11),pinnedId]);
  assert.throws(()=>projectBoard(rows.slice(0,10),'aum',links,fixed),/不足 10 个项目/);
  // 已在币安榜内时只计一次，名次随规模变化。
  pinned.aum=16.5;
  const ranked=projectBoard(rows.toSpliced(4,0,pinned),'aum',links,fixed);
  assert.deepEqual(ranked.projects,board.projects.filter(id=>id!==pinnedId).toSpliced(2,0,pinnedId));
});

test('仅排除爽翻天私域，两个固定项目均按规模排序且不重复占位',()=>{
  const priv='5305676723349594113', pub='5170016259600335617';
  const ids=[priv,pub,...Array.from({length:10},(_,i)=>String(10000000000+i))];
  const rows=ids.map((leadPortfolioId,i)=>({leadPortfolioId,aum:100-i}));
  const links=new Map([...ids,pinnedId,projectPinnedId].map(id=>[id,[id]]));
  for (const id of [priv,pub]) links.set(id,[priv,pub]);
  const pinned={leadPortfolioId:pinnedId,aum:1};
  const hunter={leadPortfolioId:projectPinnedId,aum:2};
  const fixed=new Map([[pinnedId,pinned],[projectPinnedId,hunter]]);
  const board=projectBoard(rows,'aum',links,fixed);
  assert.deepEqual(board.projects,[...ids.slice(1,9),projectPinnedId,pinnedId]);
  // 若新项目自然上榜，应按实际规模排序且只占一个项目席位。
  hunter.aum=98.5;
  const ranked=projectBoard(rows.toSpliced(2,0,hunter),'aum',links,fixed);
  assert.deepEqual(ranked.projects,[pub,projectPinnedId,...ids.slice(2,9),pinnedId]);
});

test('按 30 天笔数筛选，零收益有交易仍入选，关联项目可补位，翻页重复只计一次',async()=>{
  const rows=Array.from({length:13},(_,i)=>({
    leadPortfolioId:String(10000000000+i),aum:100-i,copyAum:80-i,roi:0,winRate:0
  }));
  const ids=rows.map(r=>r.leadPortfolioId);
  const links=new Map(ids.map(id=>[id,[id]]));
  for (const id of ids.slice(0,3)) links.set(id,ids.slice(0,3));
  const pages=[rows.slice(0,10),rows.slice(9)];
  const inactive=new Set([ids[0],ids[5]]);
  const collect=(market=false)=>activeCandidates(n=>pages[n-1]||[],id=>links.get(id),
    id=>({won:0,total:inactive.has(id)?0:1}),market);
  const found=await collect();
  assert.equal(found.pages,2);
  for (const scale of ['aum','copyAum']) {
    const board=projectBoard(found.list,scale,links);
    assert.deepEqual(board.projects,[...ids.slice(1,5),...ids.slice(6,12)]);
  }
  assert.deepEqual(found.marketIds,[]);
  assert.deepEqual((await collect(true)).marketIds,[ids[1],ids[3],ids[4],...ids.slice(6)]);
  inactive.clear();
  assert.equal((await collect()).pages,1);
  assert.equal(projectBoard((await collect()).list,'aum',links).projects[0],ids[0]);
  await assert.rejects(activeCandidates(()=>pages[0],id=>links.get(id),()=>({total:0})),/不足 10 个/);
  await assert.rejects(activeCandidates(()=>pages[0],id=>links.get(id),()=>null),/交易笔数/);
});

test('最新两种规模和跨平台榜的币安项目都需有近 30 天交易，缺失和零笔均不能通过校验',()=>{
  const data=read('days/'+index.latest);
  const {profiles,boards,platforms,minOrders30d}=data.futures;
  assert.equal(minOrders30d,1);
  const marketIds=platforms.binance.rows.map(r=>r.id);
  const ids=[...marketIds,...Object.values(boards).flatMap(b=>b.projects)];
  for (const id of ids) assert(profiles[id].windows[30].orders.total>=1);
  const m=profiles[marketIds[0]].windows[30];
  m.orders={total:0,won:0};
  assert.throws(()=>validate(data),/近 30 天/);
  delete m.orders;
  assert.throws(()=>validate(data),/近 30 天/);
});

test('最新两种规模只保留项目榜，均执行观察名单规则',()=>{
  const data=read('days/'+index.latest);
  const {profiles,boards}=data.futures;
  assert.equal(data.futures.pinnedId,profiles[pinnedId] && pinnedId);
  assert.equal(data.futures.projectPinnedId,profiles[projectPinnedId] && projectPinnedId);
  if (profiles[projectPinnedId]) assert.equal(profiles[projectPinnedId].type,'PUBLIC');
  assert(!profiles['5305676723349594113']);
  assert(!profiles['5261429206216458753']);
  for (const board of Object.values(boards)) {
    assert.equal(board.projects.includes(projectPinnedId),!!profiles[projectPinnedId]);
    assert.deepEqual(Object.keys(board),['projects']);
    assert.equal(board.projects.includes(pinnedId),!!profiles[pinnedId]);
    assert(!board.projects.some(id=>profiles[id].links.includes('5261429206216458753')));
  }
  profiles[boards.copyAum.projects[0]].links.push('5341886042656252161');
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
  const p=data.futures.profiles[data.futures.boards.copyAum.projects[0]];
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
      assert.deepEqual(summary.futures[scale].map(row=>row.id),snap.futures.boards[scale].projects);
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
      const ids=new Set();
      for (const scale of ['copyAum','aum']) {
        const {projects}=boards[scale];
        assert.deepEqual(day.futures.boards[scale],{projects});
        projects.forEach(id=>ids.add(id));
      }
      assert.deepEqual(new Set(Object.keys(day.futures.profiles)),ids);
      for (const id of ids) {
        const {count,copyAum,aum,marginBalance}=profiles[id];
        const expected={count,copyAum,aum};
        if (marginBalance!==undefined) expected.marginBalance=marginBalance;
        assert.deepEqual(day.futures.profiles[id],expected);
      }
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
