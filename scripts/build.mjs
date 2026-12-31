import { readdir, readFile, mkdir, writeFile } from 'node:fs/promises';
import { archive, validate, scales } from './core.mjs';
import assert from 'node:assert/strict';

const dir = 'docs/data/';
const files = (await readdir(dir+'days')).filter(f=>f.endsWith('.json'));
const index = archive(files.map(f=>f.slice(0,-5)));
assert(index.latest,'请先运行 npm run refresh');
const json = obj => JSON.stringify(obj,null,2)+'\n';
const monthly = new Set(Object.values(index.months));
const history = {monthly:[]};
await mkdir(dir+'months',{recursive:true});
await mkdir(dir+'history',{recursive:true});
for (const date of index.days) {
  const snapshot = validate(JSON.parse(await readFile(dir+'days/'+date+'.json','utf8')));
  assert.equal(snapshot.date,date);
  // A compact index lets a historical profile load without fetching every ROI curve.
  const {profiles,boards} = snapshot.futures;
  const point = {date,futures:{boards:{},profiles:{}}};
  for (const scale of Object.keys(scales)) {
    const {projects} = boards[scale];
    point.futures.boards[scale] = {projects};
    for (const id of projects) {
      const {count,copyAum,aum,marginBalance} = profiles[id];
      point.futures.profiles[id] = {count,copyAum,aum,marginBalance};
    }
  }
  (history[date.slice(0,7)] ??= []).push(point);
  if (!monthly.has(date)) continue;
  history.monthly.push(point);
  const summary = {date, capturedAt:snapshot.capturedAt, futures:{}};
  for (const scale of Object.keys(scales)) {
    summary.futures[scale] = boards[scale].projects.map((id,i)=>{
      const p = profiles[id];
      return {rank:i+1,id,name:p.name,type:p.type,amount:p[scale],followers:p.count,marginBalance:p.marginBalance};
    });
  }
  await writeFile(dir+'months/'+date.slice(0,7)+'.json',json(summary));
}
for (const [name,points] of Object.entries(history)) {
  await writeFile(dir+'history/'+name+'.json', JSON.stringify(points)+'\n');
}
await writeFile(dir+'index.json',json(index));
// Embed the most recent snapshot only. Treat all upstream text as data, including closing tags.
const html = await readFile('docs/index.html','utf8');
const css = await readFile('docs/assets/style.css','utf8');
const app = await readFile('docs/assets/app.js','utf8');
const insights = await readFile('docs/assets/insights.js','utf8');
const reviews = JSON.parse(await readFile('docs/manual/reviews.json','utf8'));
const manual = JSON.parse(await readFile('docs/manual/martingale.json','utf8'));
const data = await readFile(dir+'days/'+index.latest+'.json','utf8');
await writeFile('docs/offline.html',html
  .replace('<link rel="stylesheet" href="assets/style.css">',()=>'<style>'+css+'</style>')
  .replace('<script src="assets/insights.js"></script>',()=>'<script>window.embeddedReviews='+
    JSON.stringify(reviews).replaceAll('<','\\u003c')+';\n'+insights+'</script>')
  .replace('<script src="assets/app.js"></script>',()=>'<script>window.embedded='+data.replaceAll('<','\\u003c')+
    ';\nwindow.manualTags='+JSON.stringify(manual).replaceAll('<','\\u003c')+';\n'+app+'</script>'));
console.log('最新快照',index.latest,'共',index.days.length,'天',monthly.size,'个月');
