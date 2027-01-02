import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { idOk } from './core.mjs';

const root = 'https://www.binance.com/bapi/futures/v1/';
const leaderboard = 'friendly/future/copy-trade/home-page/query-list';

export async function request(endpoint, body) {
  for (let n=0; n<3; n++) {
    try {
      const r = await fetch(root + endpoint, {
        signal: AbortSignal.timeout(22000),
        ...(body && {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
      });
      if (r.status !== 200) throw new Error('HTTP ' + r.status);
      const json = await r.json();
      if (json.code !== '000000' || !json.success || !json.data) throw new Error('Binance ' + json.code + ' ' + json.message);
      return json.data;
    } catch (error) {
      console.warn(endpoint, error.message, error.cause?.message ?? '');
      if (n === 2 || /HTTP (403|451)/.test(error.message)) throw error;
      await wait(3000 * (n+1));
    }
  }
}

export function queryList({days,nickname='',pageNumber=1,dataType='AUM',hideFull=false}) {
  return request(leaderboard,{
    pageNumber,pageSize:30,timeRange:days+'D',dataType,order:'DESC',
    portfolioType:'ALL',useAiRecommended:false,favoriteOnly:false,hideFull,nickname,userAsset:0
  });
}

export function familyLookup(links=new Map()) {
  return async function familyFor(id) {
    assert(idOk(id));
    if (!links.has(id)) {
      // 币安合约详情使用共用关联接口，仅保留合约项目 ID。
      const related = await request('friendly/future/spot-copy-trade/common/spot-futures-last-lead?portfolioId='+id);
      const family = Object.entries(related)
        .filter(([key,v])=>key.startsWith('futures') && key.endsWith('LPId') && v)
        .map(([,v])=>v).sort();
      assert(family.includes(id) && family.every(idOk), '币安关联项目不完整 '+id);
      for (const key of family) links.set(key,family);
    }
    return links.get(id);
  };
}
