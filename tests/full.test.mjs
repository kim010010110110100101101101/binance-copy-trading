import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createContext, runInContext, runInNewContext } from 'node:vm';
import { collectFull, isFull, refreshFull, validateFull } from '../scripts/full.mjs';

const id=i=>String(10000000000+i);
const project=(n,count=200,limit=200)=>({
  leadPortfolioId:id(n),nickname:'同名',portfolioType:'PUBLIC',
  currentCopyCount:count,maxCopyCount:limit,aum:n*100,roi:n*10,pnl:0,mdd:5-n
});
const now=()=>Date.parse('2027-01-02T15:59:59Z');
const empty=ms=>({date:ms===now()?'2027-01-02':'2027-01-03',capturedAt:new Date(ms).toISOString(),
  platform:'binance',period:90,marketTotal:1,openTotal:1,fullCount:0,projects:[]});

test('跟单人数达到有效上限才算满员，零、缺失或异常上限不计入',()=>{
  assert(isFull(project(1)));
  assert(isFull(project(1,201)));
  assert(!isFull(project(1,199)));
  assert(isFull({...project(1,150),finalEffectiveMaxCopyCount:150}));
  assert(!isFull({...project(1),finalEffectiveMaxCopyCount:250}));
  assert(isFull({...project(1),finalEffectiveMaxCopyCount:null}));
  for (const value of [undefined,null,0,-1,1.5,NaN,'100']) {
    assert(!isFull({...project(1),maxCopyCount:value}));
    assert(!isFull({...project(1),currentCopyCount:value}));
  }
});

test('独立翻页覆盖日榜之外的满员项目，按关联去重人数，保留同名和多个满员项目',async()=>{
  const open=Array.from({length:30},(_,i)=>project(i+10,300,400));
  const a=project(1),b={...project(2),portfolioType:'PRIVATE',copierPnl:10};
  const c={...project(3),portfolioType:'SIGNAL',copierPnl:0};
  const pages=[open,[a,b],[b,c]];
  const lookup=[];
  const data=await collectFull(({pageNumber,days,dataType,hideFull})=>{
    assert.equal(days,90);
    assert.equal(dataType,'COPY_COUNT');
    return hideFull?{total:30,list:open}:{total:33,list:pages[pageNumber-1]};
  },key=>{
    lookup.push(key);
    return key===id(3)?[key]:[id(0),id(1),id(2)];
  },now);
  assert.deepEqual(lookup,[id(1),id(2),id(3)]);
  assert.equal(data.fullCount,3);
  assert.equal(data.marketTotal,33);
  assert.equal(data.openTotal,30);
  assert.throws(()=>validateFull({...data,openTotal:31}),/总数不符/);
  assert.deepEqual(data.projects.map(p=>p.id),[id(3),id(2),id(1)]);
  const js=await readFile('docs/assets/app.js','utf8');
  const summary=runInNewContext(js.slice(js.indexOf('function fullSummary'),js.indexOf('function fullPage'))+'\nfullSummary');
  assert.deepEqual({...summary(data.projects)},{traders:2,aum:600,roi:20,mdd:3,profitable:1,known:2});
  assert.deepEqual({...summary(data.projects.slice(1))},{traders:1,aum:300,roi:15,mdd:3.5,profitable:1,known:1});
  assert.equal(summary([]).roi,null);
  assert.throws(()=>validateFull({...data,platform:'okx'}));
  assert.throws(()=>validateFull({...data,projects:data.projects.slice(1)}),/满员项目数/);
  data.projects[0].count=199;
  assert.throws(()=>validateFull(data),/未满员/);
});

test('区分无人满员与数据缺失、重复分页、隐藏满员失效',async()=>{
  const open=project(2,199);
  const available={total:1,list:[open]};
  const collect=all=>collectFull(({hideFull})=>hideFull?available:all,()=>assert.fail(),now);
  assert.deepEqual(await collect(available),empty(now()));
  await assert.rejects(collect({total:3,list:[]}),/分页异常/);
  await assert.rejects(collect({total:3,list:[project(1),open]}),/筛选结果不符/);
  await assert.rejects(collectFull(()=>({total:1,list:[project(1)]})),/隐藏满员/);
  await assert.rejects(collectFull(()=>({total:0,list:[]})),/榜单异常/);
});

test('翻页中满员数量变化或项目同时出现在可跟单列表时拒绝发布',async()=>{
  const a=project(1),b=project(2,170),c=project(3,150);
  const collect=second=>collectFull(({pageNumber,hideFull})=>{
    if (hideFull) return pageNumber===1?{total:2,list:[b]}:second;
    return {total:3,list:pageNumber===1?[b]:[a,c]};
  },()=>assert.fail('不应读取关联信息'),now);
  await assert.rejects(collect({total:1,list:[c]}),/满员项目数发生变化/);
  await assert.rejects(collect({total:2,list:[a]}),/满员状态发生变化/);
});

test('北京时间每天首次成功后跳过采集，失败重试，跨日与并发均不覆盖旧记录',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'binance-full-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const next=()=>now()+1000;
  const read=async date=>JSON.parse(await readFile(join(dir,date+'.json'),'utf8'));
  await refreshFull(dir,()=>empty(now()),now);
  await refreshFull(dir,()=>assert.fail('同一天不应发请求'),now);
  await assert.rejects(refreshFull(dir,()=>empty(now()),next),/跨日/);
  await assert.rejects(refreshFull(dir,()=>{throw Error('请求失败');},next),/请求失败/);
  assert.deepEqual(await readdir(dir),['2027-01-02.json']);
  await Promise.all([0,1].map(i=>refreshFull(dir,()=>empty(next()+i),next)));
  assert.deepEqual((await readdir(dir)).sort(),['2027-01-02.json','2027-01-03.json']);
  assert.deepEqual(await read('2027-01-02'),empty(now()));
  validateFull(await read('2027-01-03'));
});

test('满员榜独立归档，离线页内嵌最近一份有效满员快照',async()=>{
  const {fullDays}=JSON.parse(await readFile('docs/data/index.json','utf8'));
  const html=await readFile('docs/offline.html','utf8');
  const full=JSON.parse(html.match(/window\.embeddedFull=(.+);\n/)[1]);
  const latest=fullDays.at(-1);
  assert.deepEqual(full,latest?validateFull(JSON.parse(await readFile('docs/data/full/'+latest+'.json','utf8'))):null);
});

test('满员榜单独加载，跨日先验证新文件，保留所选历史日期，不拉取小时榜',async()=>{
  const [old,today,tomorrow]=['2027-01-01','2027-01-02','2027-01-03'];
  const index={latest:old,days:[old],months:{'2027-01':old},capturedAt:old+'T00:00:00Z',fullDays:[today]};
  const paths=[];
  let missing=true;
  const node={addEventListener(){},classList:{toggle(){}}};
  const context=createContext({
    URLSearchParams,location:{hash:'#full',search:'',pathname:'/'},history:{replaceState(){}},
    console:{warn(){},error(error){throw error;}},window:{addEventListener(){}},setInterval(){},
    document:{addEventListener(){},querySelector:()=>node,querySelectorAll:()=>[]},
    fetch:async url=>{
      const path=url.split('?')[0];
      paths.push(path);
      if (path==='data/index.json') return {ok:true,json:()=>structuredClone(index)};
      if (path==='manual/martingale.json') return {ok:true,json:()=>({})};
      if (path==='manual/reviews.json') return {ok:true,json:()=>({})};
      if (path==='data/full/'+today+'.json') return {ok:true,json:()=>empty(now())};
      if (path==='data/full/'+tomorrow+'.json') return {ok:!missing,json:()=>empty(now()+1000)};
      throw Error('未预期的请求 '+path);
    }
  });
  const run=js=>runInContext(js,context);
  run(await readFile('docs/assets/insights.js','utf8'));
  await run(await readFile('docs/assets/app.js','utf8'));
  assert.equal(run('snap.date'),today);
  const check=()=>run('lastCheck=0;checkNewSnapshot()');
  index.fullDays.push(tomorrow);
  await check();
  assert.equal(run('snap.date'),today);
  missing=false;
  await check();
  assert.equal(run('snap.date'),tomorrow);
  await run('fullDate="2027-01-02";render()');
  index.capturedAt=old+'T01:00:00Z';
  await check();
  assert.equal(run('snap.date'),today);
  assert(!paths.some(path=>path.startsWith('data/days/')));
});
