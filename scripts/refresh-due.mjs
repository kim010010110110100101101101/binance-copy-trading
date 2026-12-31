import { readFileSync, readdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// 按实际采集时间判断。预留约 10 分钟给调度抖动、采集和构建。
export function refreshDue(capturedAt,now=Date.now()) {
  const elapsed=now-Date.parse(capturedAt);
  return !Number.isFinite(elapsed) || elapsed<0 || elapsed>=50*60_000;
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const dir='docs/data/days/';
  const file=readdirSync(dir).filter(f=>/^\d{4}-\d\d-\d\d\.json$/.test(f)).sort().at(-1);
  const capturedAt=file && JSON.parse(readFileSync(dir+file,'utf8')).capturedAt;
  const due=refreshDue(capturedAt);
  const age=Math.floor((Date.now()-Date.parse(capturedAt))/60_000);
  console.error('上次采集',capturedAt??'暂无记录',Number.isFinite(age)?'距今 '+age+' 分钟':'',due?'开始更新':'不足 50 分钟，跳过本次更新');
  console.log('due='+due);
}
