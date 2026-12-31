import test from 'node:test';
import assert from 'node:assert/strict';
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
