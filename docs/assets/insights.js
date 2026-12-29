'use strict';
// This file renders recorded observations only. Manual strategy tags live separately.
let reviews={};
async function readReviews() {
  if (local) return window.embeddedReviews || {};
  try {
    const response=await fetch('manual/reviews.json',{cache:'no-cache'});
    if (response.ok) return await response.json();
  } catch { /* The quantitative analysis still works without the editorial notes. */ }
  return {};
}
function reviewFor(row) {
  const item=reviews[row.id];
  return item?.period===90 && item.date<=snap.date && Array.isArray(item.sections) ? item : null;
}
function sample(row) {
  return row.positions?.byPeriod?.[90];
}
function duration(minutes) {
  if (minutes<1) return '不足 1 分钟';
  if (minutes<60) return minutes+' 分钟';
  if (minutes<1440) return fmt(minutes/60,1)+' 小时';
  return fmt(minutes/1440,1)+' 天';
}
function styleSummary(row) {
  const pos=sample(row),m=row.metrics,total=m.orders?.total;
  const age=Math.max(1,Math.ceil((Date.parse(snap.capturedAt)-row.start)/86400000));
  const span=Math.min(age||90,90);
  const known=m.mix?.filter(([key])=>key!=='OTHER')||[];
  const primary=known[0];
  const share=known.slice(0,2).reduce((s,p)=>s+p[1],0);
  const daily=total/span;
  const win=total>0?100* m.orders.won/total:null;
  const tags=[];
  const facts=[];
  if (total===0) {
    tags.push('暂无交易记录');
    facts.push('币安本期统计为 0 笔，无法判断交易节奏或持仓方向。');
  } else {
    if (total>0) {
      tags.push(daily>=10?'交易密集':daily>=1?'交易较频繁':daily<0.25?'交易稀疏':'间歇交易');
      if (span<90) facts.push('项目启动约 '+span+' 天，尚未覆盖完整 90 天。');
      if (total<5) facts.push('只有 '+total+' 笔交易，单笔结果会明显改变胜率。');
      else if (daily>=1) facts.push('平均每天约 '+fmt(daily,1)+' 笔。');
      else facts.push('平均约 '+fmt(1/daily,1)+' 天一笔。');
    }
    if (pos?.n>=5) {
      tags.push(pos.medianMinutes<1440?'持仓偏短':'持仓偏长');
      tags.push(pos.long/pos.n>=0.65?'偏多':pos.long/pos.n<=0.35?'偏空':'多空均衡');
    }
    if (primary) {
      if (primary[1]>=50) facts.push(primary[0]+' 单一品种占交易量的 '+fmt(primary[1],1)+'%，该品种波动对交易结果的影响值得关注。');
      else if (share>=60) facts.push(known[0][0]+' 和 '+known[1][0]+' 合计占交易量的 '+fmt(share,1)+'%。');
      else if (primary[1]<15) facts.push('最大的单一品种 '+primary[0]+' 仅占 '+fmt(primary[1],1)+'%，交易较分散。');
      else facts.push('交易量最大的品种是 '+primary[0]+'，占比 '+fmt(primary[1],1)+'%。');
    }
  }
  if (m.mdd>=50) tags.push('深度回撤');
  else if (win>=80 && total>=10) tags.push(m.roi<0?'高胜率仍亏损':'高胜率');
  if (lag(m)) facts.push(lag(m)+'，末段数据可能滞后。');
  const risk=[];
  if (pos?.n>=5 && pos.grossGains>0 && pos.largestLoss>=pos.grossGains*0.75) {
    risk.push('样本中最大一笔亏损相当于全部盈利仓收益的 '+fmt(100*pos.largestLoss/pos.grossGains,1)+'%，少数亏损就可能改写整体结果。');
  } else if (pos?.wins>=5 && pos.grossGains>0 && pos.largestGain/pos.grossGains>=0.4) {
    risk.push('样本中最大一笔盈利贡献了盈利总额的 '+fmt(100*pos.largestGain/pos.grossGains,1)+'%，错过这笔交易会明显影响结果。');
  } else if (pos?.wins>=3 && pos.losses>=3 && pos.grossGains>0 && pos.grossLosses/pos.losses>pos.grossGains/pos.wins*1.5) {
    risk.push('样本中平均每笔亏损是平均每笔盈利的 '+fmt((pos.grossLosses/pos.losses)/(pos.grossGains/pos.wins),1)+' 倍，胜率要和单笔盈亏一起看。');
  } else if (total>=10 && win>=80 && m.roi<0) {
    risk.push('胜率达到八成，窗口收益仍为负。盈利笔数不能反映每次盈亏的大小。');
  } else if (m.mdd>=50) {
    risk.push('本期最大回撤达到 '+fmt(m.mdd,1)+'%，期间曾从高点回落至少一半。');
  } else if (total>=10 && daily>=10) {
    risk.push('交易密集，跟单者与带单员之间的手续费和成交价差可能逐笔累积。');
  }
  if (m.pnl*m.copierPnl<0 && Math.abs(m.pnl)>=0.01 && Math.abs(m.copierPnl)>=0.01) {
    risk.push('带单与跟单者合计盈亏方向相反，资金规模和进出时间可能不同。');
  }
  if (!risk.length && total===0) risk.push('没有新增交易记录也可能仍有未平仓位，不能据此认定空仓。');
  if (!risk.length && !pos && row.type==='PRIVATE') risk.push('私域未提供可用的完整平仓记录，无法判断加仓方式。');
  return {tags,facts:facts.join('')||'当前快照缺少交易明细，仅显示币安公布的业绩。',risk:risk.join('')};
}
function mixChart(m) {
  const parts=(m.mix||[]).filter(([a])=>a!=='OTHER');
  if (!parts.length) return '<p class="ins-note">本周期暂无交易量分布。</p>';
  const top=parts.slice(0,4);
  const other=m.mix.filter(p=>!top.includes(p)).reduce((sum,p)=>sum+p[1],0);
  if (other>0) top.push(['其他',other]);
  const bands=top.map(([symbol,n],i)=>`<i class="asset-${symbol==='其他'?4:i}" style="flex:${n}" title="${esc(symbol)} ${fmt(n)}%"></i>`);
  return `<div class="mix-chart">${bands.join('')}</div>
    <div class="mix-values">${top.map(([symbol,n],i)=>`<div><i class="asset-${symbol==='其他'?4:i}"></i>${esc(symbol)}<b>${fmt(n,1)}%</b></div>`).join('')}</div>`;
}
function samplePanel(row) {
  const pos=sample(row);
  if (!pos) {
    const line=!row.positions?'此快照未取得平仓明细。':row.type==='PRIVATE'?'私域项目未展示可用的平仓明细。':'近 90 天未找到完整平仓样本。';
    return `<p class="ins-note">${line}无法判断持仓时长和多空偏好。</p>`;
  }
  const span=[pos.firstClose,pos.lastClose].map(t=>china(t).slice(0,10));
  const lines=[
    ['持仓中位数',duration(pos.medianMinutes)],
    ['不足一天',pos.underDay+' / '+pos.n],
    ['多单 / 空单',pos.long+' / '+(pos.n-pos.long)],
    ['盈利 / 亏损',pos.wins+' / '+pos.losses],
    ['平均盈利 · USDT',pos.wins?fmt(pos.grossGains/pos.wins):'—'],
    ['平均亏损 · USDT',pos.losses?fmt(pos.grossLosses/pos.losses):'—'],
    ['最大盈利 · USDT',pos.wins?fmt(pos.largestGain):'—'],
    ['最大亏损 · USDT',pos.losses?fmt(pos.largestLoss):'—'],
    ['多单净额 · USDT',pos.long?signed(pos.longPnl,0):'—'],
    ['空单净额 · USDT',pos.long<pos.n?signed(pos.shortPnl,0):'—'],
    ['盈利仓持仓中位数',pos.winMinutes==null?'—':duration(pos.winMinutes)],
    ['亏损仓持仓中位数',pos.lossMinutes==null?'—':duration(pos.lossMinutes)]
  ];
  const net=pos.grossGains-pos.grossLosses;
  if (pos.n>=5 && pos.wins) lines.push(
    ['样本净额 · USDT',signed(net)],
    ['剔除最大盈利仓后',signed(net-pos.largestGain)]
  );
  return `<div class="ins-mini">${lines.map(([k,v])=>`<div>${k}<b>${v}</b></div>`).join('')}</div>
    <p class="sample-date">${pos.n} 个样本 · 平仓于 ${[...new Set(span)].join(' 至 ')}${row.positions.limited?' · 仅覆盖部分历史':''}${pos.n<5?' · 样本偏少':''}</p>`;
}
function worstDrawdown(data) {
  let peak=0,from=0,to=0,depth=0;
  for (let i=1;i<data.length;i++) {
    if (data[i][1]>data[peak][1]) peak=i;
    const base=100+data[peak][1];
    const loss=base>0?(data[peak][1]-data[i][1])/base:0;
    if (loss>depth) { depth=loss; from=peak; to=i; }
  }
  if (!depth) return null;
  const recovery=data.findIndex(([,v],i)=>i>to && v>=data[from][1]);
  return {from,to,depth,recovery};
}
function drawdownChart(row) {
  const iso=ms=>new Date(ms).toISOString().slice(0,10);
  const data=row.metrics.series.filter(([t])=>!row.start||iso(t*1000)>=iso(row.start));
  const drawdown=worstDrawdown(data);
  if (!drawdown) return '';
  const {from,to,depth,recovery}=drawdown;
  const ys=data.map(p=>p[1]), low=Math.min(...ys), high=Math.max(...ys);
  const elapsed=(a,b)=>Math.floor(data[b][0]/86400)-Math.floor(data[a][0]/86400);
  const recoveryText=recovery>=0?'低点后 '+elapsed(to,recovery)+' 天收复前高':
    '截至曲线末端仍低于该高点 '+fmt(100*(ys[from]-ys.at(-1))/(100+ys[from]))+'%';
  const x=i=>(i/(data.length-1)*100).toFixed(2);
  const y=i=>(6+88*(high-ys[i])/(high-low)).toFixed(2);
  const dates=i=>iso(data[i][0]*1000).slice(5);
  const line=(start,end)=>data.slice(start,end+1).map((_,k)=>x(start+k)+','+y(start+k)).join(' ');
  const points=[[from,'回撤前高','blue'],[to,'区间低点','red'],[recovery,'收复前高','green']];
  return `<section class="risk-path">
    <div class="path-head"><h3>90 天累计收益率</h3><span>${dates(0)} 至 ${dates(data.length-1)} · UTC</span></div>
    <div class="path-plot">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <rect x="${x(from)}" y="0" width="${Number(x(to))-Number(x(from))}" height="100" fill="#fff1ed"/>
        <polyline points="${line(0,data.length-1)}" stroke="#3677bb"/>
        <polyline points="${line(from,to)}" stroke="#cf5359"/>
      </svg>
      ${points.filter(([i])=>i>=0).map(([i,k,c])=>`<i class="${c}" title="${k} · ${dates(i)} ${percent(ys[i])}" style="left:${x(i)}%;top:${y(i)}%"></i>`).join('')}
    </div>
    <div class="path-data">${points.map(([i,k,c])=>`<div><i class="${c}"></i>${k}<b>${i>=0?dates(i)+' · '+percent(ys[i]):'截至采集未收复'}</b></div>`).join('')}</div>
    <p class="path-note">从前高到低点历时 ${elapsed(from,to)} 天，净值回撤 ${fmt(depth*100)}%。${recoveryText}。</p>
  </section>`;
}
function reviewBlock(row) {
  const note=reviewFor(row);
  if (!note) return '<p class="ins-note">该项目尚无截至所选日期的独立复盘。</p>';
  return `<section class="review">
    <div class="ins-caption">交易复盘 <span>截至 ${esc(note.date)} · 近 90 天</span></div>
    <h3>${esc(note.title)}</h3><p class="thesis">${esc(note.text)}</p>
    ${note.sections.map(([heading,body],i)=>`<section class="review-part">
      <h4><span>0${i+1}</span>${esc(heading)}</h4><p>${esc(body)}</p></section>`).join('')}
    <div class="watch"><b>后续观察</b><p>${esc(note.watch)}</p></div>
    <p class="review-source">依据币安合约项目的 90 天业绩、品种分布和可见交易记录。曲线按 UTC 日期，成交按北京时间。以下每日统计会随快照变化，独立复盘保留撰写时的数据。</p>
  </section>`;
}
function styleDetail(row) {
  const m=row.metrics,orders=m.orders,info=styleSummary(row);
  const win=orders?orders.total?orders.won/orders.total*100:null:m.winRate;
  const stats=[
    ['收益率',percent(m.roi),tone(m.roi)],
    ['最大回撤',fmt(m.mdd)+'%',''],
    ['胜率',win==null?'—':fmt(win,1)+'%',''],
    ['盈利笔数 / 总笔数',orders?fmt(orders.won,0)+' / '+fmt(orders.total,0):'—',''],
    ['跟单者盈亏 · USDT',signed(m.copierPnl,0),tone(m.copierPnl)]
  ];
  return `<article class="panel ins-detail">
    <div class="ins-head"><div class="ins-title"><h2>${esc(row.name)}</h2>${badge(row.id)}<span class="tag">${esc(types[row.type]||'其他')}</span></div>
      <button class="link" data-open="${row.id}">项目详情 →</button></div>
    <div class="ins-tags">${info.tags.map(t=>`<span>${esc(t)}</span>`).join('')}</div>
    <div class="ins-numbers">${stats.map(([k,v,color])=>`<div>${k}<b class="${color}">${v}</b></div>`).join('')}</div>
    ${reviewBlock(row)}
    <div class="reading"><h3>90 天数据观察 · ${snap.date}</h3><p>${esc(info.facts)}</p>
      ${info.risk?`<p class="ins-risk"><b>留意</b>${esc(info.risk)}</p>`:''}</div>
    ${drawdownChart(row)}
    <div class="ins-charts"><section><h3>交易量分布</h3>${mixChart(m)}</section>
      <section><h3>公开平仓样本</h3>${samplePanel(row)}</section></div>
    <div class="ins-foot"><a href="#about">统计口径</a>${external(official(row.id),'币安项目详情')}</div>
  </article>`;
}
function stylePage() {
  const row=rows.find(p=>p.id===state.selected)||rows[0];
  const choices=Object.fromEntries(rows.map(r=>[r.id,r.rank+'. '+r.name+' · '+(types[r.type]||'其他')]));
  const list=rows.map(r=>{
    const {tags}=styleSummary(r);
    const brief=tags.slice(0,2).join(' · ')||'交易明细不足';
    return `<button data-trader="${r.id}" aria-pressed="${r.id===row.id}">
      <span class="ins-rank">${r.rank}</span>
      <span class="ins-person"><span><strong>${esc(r.name)}</strong>${badge(r.id)}</span>
      <small>${esc(types[r.type]||'其他')} · ${esc(brief)}</small></span>
      <b class="${tone(r.metrics.roi)}">${percent(r.metrics.roi)}</b>
    </button>`;
  }).join('');
  return `<div class="ins-layout">
    <section class="panel ins-roster">
      <div class="ins-heading"><h1>带单风格点评</h1><span>90 天收益率</span></div>
      <div class="ins-list">${list}</div>
      <div class="ins-mobile"><select id="trader" aria-label="查看带单员风格">${options(choices,row.id)}</select>
        <div class="arrows"><button data-next="-1" aria-label="上一位">‹</button><button data-next="1" aria-label="下一位">›</button></div>
      </div>
    </section>
    ${styleDetail(row)}
  </div>
  <div class="ins-disclosure">风格点评固定使用币安近 90 天数据。仓位样本取自最多 500 条公开记录，仅计全部平仓，可能覆盖不全。交易笔数与已平仓仓位数的统计口径不同。</div>`;
}
function chooseTrader(id) {
  state.selected=id;
  $('.ins-detail').outerHTML=styleDetail(rows.find(r=>r.id===id));
  document.querySelectorAll('[data-trader]').forEach(el=>el.setAttribute('aria-pressed',el.dataset.trader===id));
  $('#trader').value=id;
  if ($('.ins-layout').getBoundingClientRect().top<0) $('.ins-layout').scrollIntoView({block:'start'});
  updateUrl();
}
