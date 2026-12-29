import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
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
    {...trade,positionId:'f',closed:now-9*hour},
    {...trade,positionId:'g',opened:Date.UTC(2026,8,1),closed:Date.UTC(2026,9,1)-1},
    {...trade,positionId:'h',opened:Date.UTC(2026,8,29),closed:Date.UTC(2026,9,1),closingPnl:0}
  ]};
  const {limited,byPeriod:s}=sampleStats(data,now);
  assert(limited);
  assert.deepEqual(Object.keys(s),['90']);
  const stats=s[90];
  assert.equal(stats.n,4);
  assert.equal(stats.medianMinutes,25*60);
  assert.equal(stats.long,3);
  assert.equal(stats.underDay,2);
  assert.equal(stats.largestLoss,11);
  assert.equal(stats.largestGain,42);
  assert.equal(stats.winMinutes,12*60);
  assert.equal(stats.lossMinutes,30*60);
  assert.equal(stats.wins,2);
  assert.equal(stats.grossGains,54);
  assert.equal(stats.longPnl,54);
  assert.equal(stats.shortPnl,-11);
  assert.equal(sampleStats(null,now),null);
  assert.deepEqual(sampleStats({list:[],total:0},now).byPeriod,{});
});

test('统计新仓与同向仓的重叠，跨期旧仓计入在仓数，平仓时刻不重叠',()=>{
  const now=Date.parse('2026-12-29T04:30:00Z');
  const day=86400000;
  const firstDay=Date.UTC(2026,9,1);
  const trade=(positionId,a,b,side='Long')=>({positionId,side,symbol:'BTCUSDT',avgCost:100,maxOpenInterest:1,status:'All Closed',closingPnl:0,
    opened:firstDay+a*day,closed:firstDay+b*day});
  const list=[trade('a',-30,2),trade('b',1,4),trade('c',1,2,'Short'),trade('d',4,6)];
  const result=sampleStats({list},now).byPeriod[90];
  assert.equal(result.entries,3);
  assert.equal(result.sameSide,1);
  assert.equal(result.peakOpen,3);
  assert.equal(result.peakSide,2);
});

test('近 90 天无可核实开仓时，即使有旧点评、交易笔数或平仓记录也不作评价',()=>{
  const now=Date.parse('2026-12-29T04:30:00Z');
  const trade={positionId:'a',opened:Date.UTC(2026,9,1),closed:now-1,status:'All Closed',
    side:'Long',symbol:'BTCUSDT',avgCost:100,maxOpenInterest:1,closingPnl:1};
  const history=fields=>sampleStats({list:[{...trade,...fields}]},now);
  const context={snap:{date:'2026-12-29'},state:{fit:'balanced'},note:{period:90,date:'2026-12-28',opening:'可核实',
    fit:{balanced:{verdict:'先做模拟',reason:'模拟验证'},active:{verdict:'可试跟',reason:'按比例'}}}};
  const ui=runInNewContext(readFileSync('docs/assets/insights.js','utf8')+
    '\nreviews={example:note}; ({reviewFor,verdictFor,reviewBlock,styleSummary})',context);
  const row={id:'example',metrics:{orders:{total:100,won:90},mdd:55}};
  for (const positions of [null,{},sampleStats({list:[]},now),history({opened:trade.opened-1}),
    history({avgCost:0}),history({maxOpenInterest:null}),history({symbol:''}),history({side:'BOTH'}),
    history({status:'Partially Closed'}),{byPeriod:{90:{n:10}}}]) {
    row.positions=positions;
    assert.equal(ui.reviewFor(row),null);
    assert.equal(ui.verdictFor(row),'不评价');
    assert.equal(ui.styleSummary(row).length,0);
    assert.match(ui.reviewBlock(row),/本期不做评价/);
  }
  row.positions=history({});
  assert.equal(ui.verdictFor(row),'先做模拟');
  assert.equal(ui.verdictFor({...row,id:'other'}),'待点评');
  context.state.fit='active';
  assert.equal(ui.verdictFor(row),'可试跟');
  assert.equal(ui.reviewFor(row).text,'按比例');
  assert.equal(ui.verdictFor({...row,positions:null}),'不评价');
  context.snap.date='2026-12-27';
  assert.equal(ui.verdictFor(row),'待点评');
});

test('单日风险剔除启动前、缺口及当日未完结的曲线点',()=>{
  const calc=runInNewContext(readFileSync('docs/assets/insights.js','utf8')+'\ndailyRisk');
  const t=Date.UTC(2026,9,1)/1000;
  const series=[[0,900],[1,100],[2,80],[4,0],[5,5],[6.5,-90]].map(([d,v])=>[t+86400*d,v]);
  const snap=new Date((t+86400*6.75)*1000).toISOString();
  assert.deepEqual({...calc(series,(t+86400)*1000,snap)},{n:2,worst:-10,drops:1,highs:0,deepDays:2,longest:1});
  assert.deepEqual({...calc([],0,snap)},{n:0,worst:null,drops:0,highs:0,deepDays:0,longest:0});
});

test('净值创新高不重复计算相等的前高，回撤天数和单日跌幅分开统计',()=>{
  const calc=runInNewContext(readFileSync('docs/assets/insights.js','utf8')+'\ndailyRisk');
  const t=Date.UTC(2026,9,1)/1000;
  const series=[0,100,90,80,75,100,101,101,99].map((v,i)=>[t+86400*i,v]);
  const result=calc(series,t*1000,'2026-10-10T10:00:00Z');
  assert.equal(result.n,8);
  assert.equal(result.highs,2);
  assert.equal(result.deepDays,2);
  assert.equal(result.longest,3);
  assert.equal(result.drops,0);
});

test('切换偏好只改变跟单判断与理由，风险、开仓与马丁依据保持一致',()=>{
  const notes=JSON.parse(readFileSync('docs/manual/reviews.json','utf8'));
  const context={snap:{date:'2026-12-29'},state:{fit:'balanced'},notes};
  const ui=runInNewContext(readFileSync('docs/assets/insights.js','utf8')+
    '\nreviews=notes; ({reviewFor,verdictFor,followStyles})',context);
  for (const [id,note] of Object.entries(notes)) {
    context.snap.date=note.date;
    const row={id,positions:{byPeriod:{90:{entries:1,n:2}}}};
    for (const fit of Object.keys(ui.followStyles)) {
      context.state.fit=fit;
      const view=ui.reviewFor(row);
      assert.equal(ui.verdictFor(row),note.fit[fit].verdict);
      assert.equal(view.text,note.fit[fit].reason);
      for (const key of ['risk','entry','sizing','opening']) assert.equal(view[key],note[key]);
      assert.equal(ui.verdictFor({id}),'不评价');
    }
  }
});

test('马丁只取人工标记，私域与未标注项目不自动定性',()=>{
  const context={strategy:()=>'',localTag:()=>'shared',tagsUnavailable:false};
  const status=runInNewContext(readFileSync('docs/assets/insights.js','utf8')+'\nstrategySummary',context);
  assert.equal(status({type:'PRIVATE'}),'无法核实');
  assert.equal(status({type:'PUBLIC'}),'证据不足');
  context.strategy=()=>'疑似马丁';
  assert.equal(status({type:'PUBLIC'}),'疑似马丁');
  context.localTag=()=>'hidden';
  assert.equal(status({type:'PUBLIC'}),'本机已隐藏');
});

test('回撤按净值相对跌幅选择峰谷，首次回到原高点视为修复',()=>{
  const worst=runInNewContext(readFileSync('docs/assets/insights.js','utf8')+'\nworstDrawdown');
  const calc=(...ys)=>worst(ys.map((y,i)=>[i*86400,y]));
  assert.equal(calc(),null);
  assert.equal(calc(100,100,200),null);
  // 前段跌幅为 50%，后段虽下跌 60 个百分点，相对回撤只有 20%。
  const a=calc(0,-50,-20,0,200,140);
  assert.deepEqual({...a},{from:0,to:1,depth:0.5,recovery:3});
  const b=calc(-10,100,-20,-5);
  assert.deepEqual({...b},{from:1,to:2,depth:0.6,recovery:-1});
});

test('独立点评可在离线页读取，公开平仓分析仅保留汇总',()=>{
  const read=path=>JSON.parse(readFileSync(path,'utf8'));
  const notes=read('docs/manual/reviews.json');
  for(const [id,note] of Object.entries(notes)) {
    assert(idOk(id) && note.title.trim());
    assert.equal(note.period,90);
    for (const key of ['risk','entry','behavior','opening','sizing','copy','watch']) assert(note[key].trim());
    for (const {verdict,reason} of Object.values(note.fit)) {
      assert(['不建议跟','先做模拟','可试跟','优先考虑'].includes(verdict));
      assert(reason.trim());
    }
    assert(!('martingale' in note));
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
      assert(stats.n>0 && stats.n<=500 && stats.long<=stats.n);
      assert(stats.wins+stats.losses<=stats.n);
      if (stats.longPnl!=null) assert(Math.abs(stats.longPnl+stats.shortPnl-stats.grossGains+stats.grossLosses)<0.001);
    }
  }
});
