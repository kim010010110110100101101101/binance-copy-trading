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
  return item?.date<=snap.date ? item : null;
}
function sample(row) {
  return row.positions?.byPeriod[state.period];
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
  const span=Math.min(age||state.period,state.period);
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
      if (span<state.period) facts.push('项目启动约 '+span+' 天，实际历史短于所选周期。');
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
  } else if (state.period<90 && row.windows[90].mdd>m.mdd+20) {
    risk.push('90 天最大回撤为 '+fmt(row.windows[90].mdd,1)+'%，比本期高 '+fmt(row.windows[90].mdd-m.mdd,1)+' 个百分点。');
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
    const line=!row.positions?'此快照未取得平仓明细。':row.type==='PRIVATE'?'私域项目未展示可用的平仓明细。':'所选周期内未找到完整平仓样本。';
    return `<p class="ins-note">${line}无法判断持仓时长和多空偏好。</p>`;
  }
  const span=[pos.firstClose,pos.lastClose].map(t=>china(t).slice(0,10));
  const lines=[
    ['持仓中位数',duration(pos.medianMinutes)],
    ['不足一天',pos.underDay+' / '+pos.n],
    ['多单 / 空单',pos.long+' / '+(pos.n-pos.long)],
    ['盈利 / 亏损',pos.wins+' / '+pos.losses],
    ['最大盈利 · USDT',pos.wins?fmt(pos.largestGain):'—'],
    ['最大亏损 · USDT',pos.losses?fmt(pos.largestLoss):'—']
  ];
  return `<div class="ins-mini">${lines.map(([k,v])=>`<div>${k}<b>${v}</b></div>`).join('')}</div>
    <p class="sample-date">${pos.n} 个样本 · 平仓于 ${[...new Set(span)].join(' 至 ')}${row.positions.limited?' · 仅取最近一页':''}${pos.n<5?' · 样本偏少':''}</p>`;
}
function reviewBlock(row) {
  const note=reviewFor(row);
  if (!note) return '';
  return `<div class="review">
    <div class="ins-caption">交易复盘 <span>${esc(note.date)} · 以当日近 30 天为主</span></div>
    <h3>${esc(note.title)}</h3><p>${esc(note.text)}</p>
  </div>`;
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
    <div class="reading"><h3>${state.period} 天观察</h3><p>${esc(info.facts)}</p>
      ${info.risk?`<p class="ins-risk"><b>留意</b>${esc(info.risk)}</p>`:''}</div>
    <div class="ins-charts"><section><h3>交易量分布</h3>${mixChart(m)}</section>
      <section><h3>公开平仓样本</h3>${samplePanel(row)}</section></div>
    ${reviewBlock(row)}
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
      <div class="ins-heading"><h1>带单风格点评</h1><span>${state.period} 天收益率</span></div>
      <div class="ins-list">${list}</div>
      <div class="ins-mobile"><select id="trader" aria-label="查看带单员风格">${options(choices,row.id)}</select>
        <div class="arrows"><button data-next="-1" aria-label="上一位">‹</button><button data-next="1" aria-label="下一位">›</button></div>
      </div>
    </section>
    ${styleDetail(row)}
  </div>
  <div class="ins-disclosure">交易笔数来自币安的周期统计。持仓分析从最近 100 条公开记录中选取本期全部平仓的仓位，可能只覆盖部分交易。复盘保留撰写日期，切换周期仅改变当期观察与统计。</div>`;
}
function chooseTrader(id) {
  state.selected=id;
  $('.ins-detail').outerHTML=styleDetail(rows.find(r=>r.id===id));
  document.querySelectorAll('[data-trader]').forEach(el=>el.setAttribute('aria-pressed',el.dataset.trader===id));
  $('#trader').value=id;
  updateUrl();
}
