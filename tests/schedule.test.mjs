import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { refreshDue } from '../scripts/refresh-due.mjs';

test('半小时检查按上次采集时间判断，跨北京时间零点和月末不重复刷新',()=>{
  const last='2026-12-31T15:19:00.000Z';
  const start=Date.parse(last);
  assert.equal(refreshDue(last,start+50*60_000-1),false);
  assert.equal(refreshDue(last,start+50*60_000),true);
  assert.equal(refreshDue(last,Date.parse('2027-01-01T00:17:00+08:00')),true);
  for (const t of [undefined,null,'invalid','2027-01-02T00:00:00Z']) {
    assert.equal(refreshDue(t,start),true);
  }
});

test('每小时两次检查，正常每小时采集一次，错过一次后半小时可补采',()=>{
  const first=Date.parse('2026-12-31T00:17:00Z');
  const simulate=checks=>{
    let last;
    return checks.filter(min=>{
      const now=first+min*60_000;
      if (!refreshDue(last,now)) return false;
      last=new Date(now+90_000).toISOString();
      return true;
    });
  };
  assert.deepEqual(simulate([0,30,60,90,120]),[0,60,120]);
  assert.deepEqual(simulate([0,30,90,120,150]),[0,90,150]);
  assert.deepEqual(simulate([0,62,64,90,120]),[0,62,120]);
});

test('预排检查在连续缺少定时事件时覆盖 12 小时，单次失败不阻塞下一轮',()=>{
  const workflow=readFileSync('.github/workflows/snapshot-coverage.yml','utf8');
  const hours=JSON.parse(workflow.match(/hour: (\[[^\n]+\])/)[1]);
  assert.deepEqual(hours,Array.from({length:12},(_,i)=>i+1));
  assert.match(workflow,/fail-fast: false/);
  const first=Date.parse('2027-01-01T15:49:00Z');
  let last=new Date(first).toISOString();
  const published=[];
  for (const hour of hours) {
    const now=first+hour*3600_000;
    if (hour===3) last=new Date(now-5*60_000).toISOString(); // 普通计划任务已更新
    if (!refreshDue(last,now) || hour===7) continue; // 第 7 小时接口故障
    last=new Date(now+90_000).toISOString();
    published.push(hour);
  }
  assert.deepEqual(published,[1,2,4,5,6,8,9,10,11,12]);
});
