'use strict';
// This file renders recorded observations only. Manual strategy tags live separately.
let reviews={};
const followStyles={steady:'稳健',balanced:'均衡',active:'进取'};
const followFocus={
  steady:'优先控制回撤、持仓规模和资金占用。',
  balanced:'兼顾交易优势、回撤修复和跟单难度。',
  active:'接受更大波动，侧重建仓和执行效率。'
};
async function readReviews() {
  if (local) return window.embeddedReviews || {};
  try {
    const response=await fetch('manual/reviews.json',{cache:'no-cache'});
    if (response.ok) return await response.json();
  } catch { /* The quantitative analysis still works without the editorial notes. */ }
  return {};
}
function hasOpeningData(row) {
  const pos=sample(row);
  return Number.isSafeInteger(pos?.entries) && pos.entries>0 && pos.entries<=pos.n;
}
function reviewFor(row) {
  if (!hasOpeningData(row)) return null;
  const item=reviews[row.id];
  const fit=item?.fit?.[state.fit];
  if (item?.period!==90 || !(item.date<=snap.date) || !fit?.verdict || !fit.reason || !item.opening) return null;
  return {...item,verdict:fit.verdict,text:fit.reason};
}
function verdictFor(row) {
  if (!hasOpeningData(row)) return '不评价';
  return reviewFor(row)?.verdict || '待点评';
}
function verdictClass(note) {
  return ({'不建议跟':'avoid','先做模拟':'wait','可试跟':'trial','优先考虑':'consider'})[note?.verdict]||'';
}
// Only the manually maintained list and the user's explicit override can set a strategy tag.
function strategySummary(row) {
  if (localTag(row.id)==='hidden') return '本机已隐藏';
  if (tagsUnavailable && localTag(row.id)==='shared') return '名单暂不可用';
  return strategy(row.id) || (row.type==='PRIVATE'?'无法核实':'证据不足');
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
// Compare adjacent completed UTC days only. The latest point can be intraday.
function dailyRisk(series,start,capturedAt) {
  const first=Math.floor((start||0)/86400000);
  const end=Math.floor(Date.parse(capturedAt)/86400000);
  const changes=[];
  let peak=-Infinity,highs=0,deepDays=0,streak=0,longest=0;
  for (let i=1;i<series.length;i++) {
    const [t,v]=series[i], [prev,base]=series[i-1];
    const day=Math.floor(t/86400);
    if (day>=end || day-1<first || Math.floor(prev/86400)!==day-1 || base<=-100) {
      streak=0;
      continue;
    }
    peak=Math.max(peak,base);
    if (v>peak) highs++;
    peak=Math.max(peak,v);
    if (100*(peak-v)/(100+peak)>=10) deepDays++;
    streak=v<peak?streak+1:0;
    longest=Math.max(longest,streak);
    changes.push(100*(v-base)/(100+base));
  }
  return {n:changes.length, highs,deepDays,longest,worst:changes.length?Math.min(...changes):null,
    drops:changes.filter(n=>n<=-10).length};
}
function styleSummary(row) {
  if (!hasOpeningData(row)) return [];
  const pos=sample(row), m=row.metrics,total=m.orders?.total;
  const age=row.start?Math.max(1,Math.ceil((Date.parse(snap.capturedAt)-row.start)/86400000)):90;
  const span=Math.min(age,90);
  const tags=[];
  if (total===0) tags.push('暂无交易记录');
  if (total>0) {
    const daily=total/span;
    tags.push(daily>=10?'交易密集':daily>=1?'交易较频繁':daily<0.25?'交易稀疏':'间歇交易');
  }
  if (pos?.n>=5) {
    tags.push(pos.medianMinutes<1440?'持仓偏短':'持仓偏长');
    tags.push(pos.long/pos.n>=0.65?'偏多':pos.long/pos.n<=0.35?'偏空':'多空均衡');
  }
  if (m.mdd>=50) tags.push('深度回撤');
  if (total>=10 && m.orders.won/total>=0.8) tags.push('高胜率');
  if (age<90) tags.push('项目约 '+age+' 天');
  return tags;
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
    ['期内新开仓',pos.entries??'—'],
    ['同向重叠开仓',pos.entries?pos.sameSide+' / '+pos.entries:'—'],
    ['同时持仓 / 同向峰值',pos.entries?pos.peakOpen+' / '+pos.peakSide:'—'],
    ['盈利仓持仓中位数',pos.winMinutes==null?'—':duration(pos.winMinutes)],
    ['亏损仓持仓中位数',pos.lossMinutes==null?'—':duration(pos.lossMinutes)]
  ];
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
  if (!hasOpeningData(row)) {
    return '<p class="no-entry">未取得近 90 天内可核实的开仓记录，本期不做评价。</p>';
  }
  const note=reviewFor(row);
  const label=strategySummary(row);
  if (!note) return `<div class="review"><p class="ins-note">该快照暂无独立风格点评。马丁标记为「${esc(label)}」。下方展示滚动风险数据。</p></div>`;
  const fields=[
    [followStyles[state.fit]+'型判断',note.verdict,verdictClass(note)],
    ['风险风格',note.risk,''],
    ['开仓评价',note.entry,''],
    ['马丁标记',label,'']
  ];
  const sections=[
    ['交易优势与风险',note.behavior],
    ['开仓是否合理',note.opening],
    ['加仓方式与马丁风险',note.sizing],
    ['值不值得跟',note.copy]
  ];
  return `<section class="review">
    <div class="ins-caption">带单员评价 <span>评于 ${esc(note.date)} · 近 90 天</span></div>
    <div class="judgments">${fields.map(([name,value,cls])=>`<div>${name}<b class="${cls}">${esc(value)}</b></div>`).join('')}</div>
    <h3>${esc(note.title)}</h3><p class="thesis">${esc(note.text)}</p>
    ${sections.map(([heading,body],i)=>`<section class="review-part">
      <h4><span>0${i+1}</span>${heading}</h4><p>${esc(body)}</p></section>`).join('')}
    <div class="watch"><b>哪些变化会影响判断</b><p>${esc(note.watch)}</p></div>
    <p class="review-source">跟单判断按所选偏好给出，依据评价日期的公开资料。风险风格和开仓评价对所有偏好一致。马丁标记由人工维护，未标记不代表已排除。</p>
  </section>`;
}
function styleData(row) {
  const m=row.metrics,orders=m.orders,tags=styleSummary(row);
  const risk=dailyRisk(m.series,row.start,snap.capturedAt);
  const win=orders?orders.total?orders.won/orders.total*100:null:m.winRate;
  const stats=[
    ['最大回撤',fmt(m.mdd)+'%',''],
    ['最差单日',percent(risk.worst),tone(risk.worst)],
    ['跌幅 ≥ 10%',risk.n?risk.drops+' / '+risk.n+' 天':'—',''],
    ['交易笔数',orders?fmt(orders.total,0):'—',''],
    ['胜率',win==null?'—':fmt(win,1)+'%','']
  ];
  return `<div class="reading"><h3>90 天风险数据 · ${snap.date}</h3>
      <div class="ins-tags">${tags.map(t=>`<span>${esc(t)}</span>`).join('')}</div>
      <div class="ins-numbers">${stats.map(([k,v,color])=>`<div>${k}<b class="${color}">${v}</b></div>`).join('')}</div>
      <p class="ins-note">数据随采集更新。单日指标只统计项目启动后可比较的完整 UTC 日变化。${esc(lag(m))}</p>
    </div>
    ${risk.n?`<div class="path-stats">
      <div>净值创新高<b>${risk.highs} / ${risk.n} 天</b></div>
      <div>回撤至少 10%<b>${risk.deepDays} / ${risk.n} 天</b></div>
      <div>最长回撤期<b>${risk.longest} 天</b></div>
    </div>`:''}
    ${drawdownChart(row)}
    <div class="ins-charts"><section><h3>公开仓位与开仓重叠</h3>${samplePanel(row)}</section>
      <section><h3>交易量分布</h3>${mixChart(m)}</section></div>`;
}
function styleDetail(row) {
  const available=hasOpeningData(row);
  return `<article class="panel ins-detail">
    <div class="ins-head"><div class="ins-title"><h2>${esc(row.name)}</h2>${available?badge(row.id):''}<span class="tag">${esc(types[row.type]||'其他')}</span></div>
      <button class="link" data-open="${row.id}">项目详情 →</button></div>
    ${reviewBlock(row)}
    ${available?styleData(row):''}
    <div class="ins-foot"><a href="#about">评价与统计口径</a>${external(official(row.id),'币安项目详情')}</div>
  </article>`;
}
function stylePage() {
  const row=rows.find(p=>p.id===state.selected)||rows[0];
  const choices=Object.fromEntries(rows.map(r=>[r.id,r.rank+'. '+r.name+' · '+(types[r.type]||'其他')+' · '+verdictFor(r)]));
  const list=rows.map(r=>{
    const available=hasOpeningData(r);
    const note=reviewFor(r);
    const brief=[types[r.type]||'其他',available?(note?.risk||'待评估'):'无开仓数据'].join(' · ');
    return `<button data-trader="${r.id}" aria-pressed="${r.id===row.id}">
      <span class="ins-rank">${r.rank}</span>
      <span class="ins-person"><span><strong>${esc(r.name)}</strong>${available?badge(r.id):''}</span>
      <small>${esc(brief)}</small></span>
      <b class="${available?verdictClass(note):'unrated'}">${esc(verdictFor(r))}</b>
    </button>`;
  }).join('');
  return `<div class="fit-caption"><b>${followStyles[state.fit]}型跟单</b> ${followFocus[state.fit]}</div>
  <div class="ins-layout">
    <section class="panel ins-roster">
      <div class="ins-heading"><h1>带单风格点评</h1><span>90 天跟单判断</span></div>
      <div class="ins-list">${list}</div>
      <div class="ins-mobile"><select id="trader" aria-label="查看带单员风格">${options(choices,row.id)}</select>
        <div class="arrows"><button data-next="-1" aria-label="上一位">‹</button><button data-next="1" aria-label="下一位">›</button></div>
      </div>
    </section>
    ${styleDetail(row)}
  </div>
  <div class="ins-disclosure">风格点评固定使用币安近 90 天数据。独立评价与滚动数据分别显示日期。最多读取 500 条公开仓位记录，只统计已全部平仓的样本，重叠数可能低估实际持仓。</div>`;
}
function revealTrader() {
  const roster=$('.ins-roster');
  const selected=$('.ins-list [aria-pressed=true]');
  if (selected.offsetHeight) {
    const top=selected.getBoundingClientRect().top-roster.getBoundingClientRect().top;
    if (top<0 || top+selected.offsetHeight>roster.clientHeight) {
      roster.scrollTop+=top-(roster.clientHeight-selected.offsetHeight)/2;
    }
  }
}
function chooseTrader(id) {
  state.selected=id;
  $('.ins-detail').outerHTML=styleDetail(rows.find(r=>r.id===id));
  document.querySelectorAll('[data-trader]').forEach(el=>el.setAttribute('aria-pressed',el.dataset.trader===id));
  $('#trader').value=id;
  revealTrader();
  if ($('.ins-layout').getBoundingClientRect().top<0) $('.ins-layout').scrollIntoView({block:'start'});
  updateUrl();
}
