import { readdir, readFile, mkdir, writeFile } from 'node:fs/promises';
import { archive, validate, markets, scales } from './core.mjs';
import assert from 'node:assert/strict';

const dir = 'docs/data/';
const files = (await readdir(dir+'days')).filter(f=>f.endsWith('.json'));
const index = archive(files.map(f=>f.slice(0,-5)));
assert(index.latest,'请先运行 npm run refresh');
const json = obj => JSON.stringify(obj,null,2)+'\n';
const monthly = new Set(Object.values(index.months));
await mkdir(dir+'months',{recursive:true});
for (const date of index.days) {
  const snapshot = validate(JSON.parse(await readFile(dir+'days/'+date+'.json','utf8')));
  assert.equal(snapshot.date,date);
  if (!monthly.has(date)) continue;
  const summary = {date, capturedAt:snapshot.capturedAt};
  for (const market of markets) {
    const {profiles,boards} = snapshot[market];
    summary[market] = {};
    for (const scale of Object.keys(scales)) {
      summary[market][scale] = boards[scale].traders.map((id,i)=>{
        const p = profiles[id];
        return {rank:i+1,id,name:p.name,type:p.type,amount:p[scale],followers:p.count};
      });
    }
  }
  await writeFile(dir+'months/'+date.slice(0,7)+'.json',json(summary));
}
await writeFile(dir+'index.json',json(index));
console.log('最新快照',index.latest,'共',index.days.length,'天',monthly.size,'个月');
