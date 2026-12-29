import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { idOk,periods } from '../scripts/core.mjs';
import { orderStats,mixStats,sampleStats } from '../scripts/style-source.mjs';

test('币安交易笔数按周期对齐，缺失和零笔分别处理',()=>{
  const data={timeRange:'30D',winOrders:0,totalOrder:0};
  assert.deepEqual(orderStats(data,30),{won:0,total:0});
  assert.equal(orderStats(data,7),null);
  assert.equal(orderStats({...data,winOrders:1},30),null);
  assert.equal(orderStats(null,30),null);
});

test('品种分布保留其他项，不接收错误周期和异常占比',()=>{
  const data={timeRange:'7D',data:[{asset:'X',volume:21.3},{asset:'OTHER',volume:78.7}]};
  assert.deepEqual(mixStats(data,7),[['OTHER',78.7],['X',21.3]]);
  assert.equal(mixStats(data,30),null);
  assert.equal(mixStats({...data,data:[]},7),null);
  assert.equal(mixStats({...data,data:[{asset:'X',volume:130}]},7),null);
});

test('按全部平仓时间归属窗口，去重并排除部分平仓、异常时间、未来记录',()=>{
  const now=Date.parse('2026-12-29T04:30:00Z');
  const hour=3600000;
  const trade={positionId:'a',opened:now-5*hour,closed:now-hour,status:'All Closed',side:'Long',closingPnl:42};
  const data={total:101,list:[
    trade,trade,
    {...trade,positionId:'b',opened:now-31*hour,side:'Short',closingPnl:-11},
    {...trade,positionId:'c',opened:now-200*hour,closed:now-180*hour,closingPnl:12},
    {...trade,positionId:'d',status:'Partially Closed'},
    {...trade,positionId:'e',closed:now+1},
    {...trade,positionId:'f',closed:now-9*hour}
  ]};
  const {limited,byPeriod:s}=sampleStats(data,now);
  assert(limited);
  assert.equal(s[7].n,2);
  assert.equal(s[7].medianMinutes,17*60);
  assert.equal(s[7].long,1);
  assert.equal(s[7].underDay,1);
  assert.equal(s[7].largestLoss,11);
  assert.equal(s[7].largestGain,42);
  assert.equal(s[30].medianMinutes,20*60);
  assert.equal(s[30].wins,2);
  assert.equal(s[30].grossGains,54);
  assert.equal(sampleStats(null,now),null);
  assert.deepEqual(sampleStats({list:[],total:0},now).byPeriod,{});
});

test('独立点评可在离线页读取，公开平仓分析仅保留汇总',()=>{
  const read=path=>JSON.parse(readFileSync(path,'utf8'));
  const notes=read('docs/manual/reviews.json');
  for(const [id,note] of Object.entries(notes)) {
    assert(idOk(id) && note.title.trim() && note.text.trim());
    assert.equal(new Date(note.date).toISOString().slice(0,10),note.date);
  }
  const offline=readFileSync('docs/offline.html','utf8');
  assert.deepEqual(JSON.parse(offline.match(/window\.embeddedReviews=(.+);\n/)[1]),notes);
  const {latest}=read('docs/data/index.json');
  for (const p of Object.values(read('docs/data/days/'+latest+'.json').futures.profiles)) {
    assert(!('list' in (p.positions||{})));
    for (const days of periods) {
      const stats=p.positions?.byPeriod[days];
      if (!stats) continue;
      assert(stats.n>0 && stats.n<=100 && stats.long<=stats.n);
      assert(stats.wins+stats.losses<=stats.n);
    }
  }
});
