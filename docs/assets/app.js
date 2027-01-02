'use strict';
const $ = selector => document.querySelector(selector);
const esc = text => String(text).replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const periods = [7,30,90,180,365];
const aumLabel = '项目总资产 AUM';
const types = {PRIVATE:'私域',PUBLIC:'公域',SIGNAL:'信号'};
const repo = 'https://github.com/kim010010110110100101101101/binance-copy-trading';
const source = 'https://www.binance.com/zh-CN/copy-trading';
const local = window.embedded;
// The shared list is manually maintained outside docs/data. Only exact portfolio IDs match.
const manualPath = 'manual/martingale.json';
const tagKey = 'binance-copy-trading:martingale:';
const tagChoices = {shared:'沿用共享名单',confirmed:'马丁',suspected:'疑似马丁',hidden:'不显示'};
let manualTags = {}, tagsUnavailable = false;
async function readSharedTags() {
  if (local) return window.manualTags;
  try {
    const response=await fetch(manualPath,{cache:'no-cache'});
    if (!response.ok) throw Error('HTTP '+response.status);
    return await response.json();
  } catch {
    tagsUnavailable=true;
    return {};
  }
}
function localTag(id) {
  try {
    const key=localStorage.getItem(tagKey+id);
    if (Object.hasOwn(tagChoices,key)) return key;
  } catch { /* Storage may be disabled for local files. */ }
  return 'shared';
}
function strategy(id) {
  const key=localTag(id);
  if (key==='hidden') return '';
  return key==='shared' ? manualTags[id]?.label || '' : tagChoices[key];
}
function badge(id) {
  const label=strategy(id);
  if (!label) return '';
  const who=localTag(id)==='shared'?'共享名单':'本机标记';
  return `<span class="strategy ${label==='马丁'?'confirmed':''}" title="${who} · 手动标注，仅适用于该合约项目">${esc(label)}</span>`;
}
function tagEditor(id) {
  const record=manualTags[id];
  const shared=record ? `共享标记 · ${esc(record.label)} · ${esc(record.reviewed)}` :
    tagsUnavailable?'共享名单暂不可用':'共享名单未标记';
  return `<div class="tag-editor">
    <div><span>${shared}</span>
      <label>本机标记 <select id="strategy" data-id="${id}">${options(tagChoices,localTag(id))}</select></label>
    </div>
    ${record?.note?`<p>${esc(record.note)}${record.label==='疑似马丁'?' 仅观察到逆势加仓，尚未确认策略规则。':''}</p>`:''}
    <small role="status" id="tag-status">本机选择仅保存在当前浏览器，按项目 ID 生效。</small>
  </div>`;
}
const fmt = (value,n=2) => value == null ? '—' : value.toLocaleString('en-US',{minimumFractionDigits:n,maximumFractionDigits:n});
const signed = (v,n=2) => v!=null && Math.abs(v)<0.5*10**(-n)?fmt(0,n):(v>0?'+':'')+fmt(v,n);
const percent = v => v==null?'—':signed(v)+'%';
const tone = v => v>0?'pos':v<0?'neg':'';
const china = ms => new Date(+new Date(ms)+28800000).toISOString().slice(0,16).replace('T',' ');
const today = () => china(Date.now()).slice(0,10);
const external = (url,label)=>`<a href="${url}" target="_blank" rel="noopener noreferrer">${label} ↗</a>`;
const activePeriod = () => page()==='style'?90:state.period;
const official = (id,days=activePeriod()) => source+'/lead-details/'+id+'?timeRange='+days+'D';
const options = (obj,current) => Object.entries(obj).map(([key,label])=>`<option value="${esc(key)}" ${String(current)===key?'selected':''}>${esc(label)}</option>`).join('');
const segment = (key,obj,selected)=>`<div class="segment ${key}">${Object.entries(obj).map(([val,text])=>`<button data-key="${key}" data-value="${val}" aria-pressed="${String(selected)===val}">${text}</button>`).join('')}</div>`;
const page = () => ['#daily','#full','#markets','#style','#monthly','#about'].includes(location.hash) ? location.hash.slice(1) : 'daily';
const qs = new URLSearchParams(location.search);
const opt = (key,values) => values.find(v=>String(v)===qs.get(key)) ?? values[0];
const state = {
  fit:opt('fit',['balanced','steady','active']),
  period:opt('period',[30,...periods]),
  date:page()==='full'?null:qs.get('date'), month:qs.get('month'), selected:qs.get('id')
};
const cache = new Map();
let index, snap, previous, rows, serial=0;
async function get(path,version) {
  const suffix=version?'?v='+encodeURIComponent(version):'';
  const response = await fetch('data/'+path+'.json'+suffix,{cache:'no-cache'});
  if (!response.ok) throw Error('HTTP '+response.status);
  return response.json();
}
async function day(date) {
  if (!date) return null;
  if (local) return local;
  if (!cache.has(date)) {
    const data = await get('days/'+date,date===index.latest?index.capturedAt:null);
    if (date!==data.date) throw Error('日期不匹配');
    if (cache.size>6) cache.delete(cache.keys().next().value);
    cache.set(date,data);
  }
  return cache.get(date);
}
function defaultSelection() {
  if (page()==='style') {
    const preferred=rows.find(r=>verdictFor(r)==='优先考虑')||rows.find(r=>verdictFor(r)==='可试跟');
    return (preferred||rows.find(reviewFor)||rows.find(hasOpeningData)||rows[0]).id;
  }
  return rows[0].id;
}
function updateUrl() {
  if (local) return;
  const params = new URLSearchParams();
  const defaults = {fit:'balanced',period:30,date:index.latest,month:index.latest.slice(0,7),selected:defaultSelection()};
  for (const [k,v] of Object.entries(state)) if (v && v!==defaults[k]) params.set(k==='selected'?'id':k,v);
  if (page()==='style') params.delete('period');
  else params.delete('fit');
  history.replaceState(null,'',location.pathname+(params.size?'?'+params:'')+'#'+page());
}
function board(data) {
  if (!data) return [];
  const m = data.futures;
  return m.boards.aum.projects.map((id,i)=>{
    const p=m.profiles[id];
    return {...p,id,rank:i+1,metrics:p.windows[activePeriod()]};
  });
}
function rankChange(row,prior) {
  const earlier = prior.find(p=>p.id===row.id);
  if (!earlier) return prior.length?'<small class="new">新进</small>':'';
  const delta=earlier.rank-row.rank;
  return `<small class="${tone(delta)}">${delta?(delta>0?'↑':'↓')+Math.abs(delta):'–'}</small>`;
}
function makePlot(m,large=false) {
  if (!m.series.length) return '<div class="empty">币安暂无曲线</div>';
  const data=m.series;
  const ys=data.map(p=>p[1]);
  const lo=Math.min(...ys,0),hi=Math.max(...ys,0);
  const padding=(hi-lo || 1)*0.09;
  const max=hi+padding, min=lo-padding;
  const coords=data.map(([t,y],i)=>[(t-data[0][0])/(data.at(-1)[0]-data[0][0]||1)*600,(max-y)/(max-min)*150]);
  const path=coords.map(([x,y],i)=>(i?'L':'M')+x.toFixed(2)+' '+y.toFixed(2)).join('');
  const color=m.roi>0?'#098976':m.roi<0?'#d74c54':'#7990a8';
  if (!large) return `<svg class="mini" viewBox="0 0 600 150" preserveAspectRatio="none" aria-hidden="true"><path d="${path}" stroke="${color}" stroke-width="1.6" fill="none" vector-effect="non-scaling-stroke"/></svg>`;
  const last=coords.at(-1);
  const yZero=max/(max-min)*100;
  const labels=[0,0.5,1].map(f=>`<div class="axis" style="top:${f*100}%"><span>${fmt(max-(max-min)*f,1)}%</span></div>`).join('');
  return `<div class="graph">
    <div class="plot" tabindex="0" role="group" aria-label="收益率曲线，左右方向键逐点查看">
      ${labels}<div class="zero" style="top:${yZero}%"></div>
      <svg viewBox="0 0 600 150" preserveAspectRatio="none" aria-hidden="true">
        <defs><linearGradient id="wash" x1="0" y1="0" x2="0" y2="1"><stop stop-color="${color}" stop-opacity=".19"/><stop offset="1" stop-color="${color}" stop-opacity=".01"/></linearGradient></defs>
        <path d="${path} L600 150 L0 150Z" fill="url(#wash)"/>
        <path d="${path}" stroke="${color}" stroke-width="2.2" fill="none" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>
      </svg>
      <b class="last-dot" style="top:${last[1]/1.5}%;background:${color}"></b>
      <div class="cursor" hidden></div><span class="tip" hidden></span>
    </div>
    <div class="ticks"><span>${china(data[0][0]*1000).slice(0,10)}</span><span>${china(data.at(-1)[0]*1000).slice(0,10)}</span></div>
  </div>`;
}
function interactive(data) {
  const plot=$('.plot');
  if (!plot) return;
  const marker=$('.cursor'), tip=$('.tip');
  let i=data.length-1;
  function show(n) {
    i=Math.max(0,Math.min(data.length-1,n));
    const [time,value]=data[i];
    const pct=(time-data[0][0])/(data.at(-1)[0]-data[0][0]||1)*100;
    marker.hidden=tip.hidden=false;
    marker.style.left=pct+'%';
    tip.style.left='clamp(70px,'+pct+'%,100% - 70px)';
    tip.textContent=china(time*1000).slice(5,10)+'   '+percent(value);
  }
  const hide=()=>{marker.hidden=tip.hidden=true};
  plot.onpointermove=e=>{
    const box=plot.getBoundingClientRect();
    const t=data[0][0]+(e.clientX-box.left)/box.width*(data.at(-1)[0]-data[0][0]);
    show(data.reduce((best,p,k)=>Math.abs(p[0]-t)<Math.abs(data[best][0]-t)?k:best,0));
  };
  plot.onkeydown=e=>{
    if (e.key==='Escape') hide();
    if (['ArrowLeft','ArrowRight'].includes(e.key)) {e.preventDefault(); show(i+(e.key==='ArrowLeft'?-1:1));}
  };
  plot.onpointerleave=plot.onblur=hide;
}

function lag(m) {
  const end=m.series.at(-1)?.[0];
  if (!end) return '暂无曲线';
  const date=china(end*1000).slice(0,10);
  return new Date(snap.date)-new Date(date)>86400000?'曲线截至 '+date.slice(5):'';
}
// 只读当前项目和所选周期的快照，历史快照不借用其他日期的转入记录。
function marginInfo(row) {
  const m=row.metrics.margin;
  if (!m) {
    const status=m===undefined?'当时未采集':row.type==='PRIVATE'?'私域未公开':'无法核实';
    return {status,detail:m===undefined?'当时未采集转账记录':row.type==='PRIVATE'?'私域未公开转账记录':'转账记录无法核实'};
  }
  if (!m.count) return {status:'未见转入',detail:'所选周期未见追加保证金转入'};
  const amount=v=>v.toLocaleString('en-US',{maximumFractionDigits:8});
  const label=activePeriod()+' 天内补保证金 · '+(m.partial?'至少 ':'')+fmt(m.count,0)+' 笔';
  const total=(m.partial?'已核实 ':'共 ')+amount(m.amount)+' USDT';
  const last='最近转入 '+china(m.lastAt)+'（北京时间） · '+amount(m.lastAmount)+' USDT';
  return {status:m.partial?'有转入（记录不全）':'有转入',label,total,last,detail:[label,total,last].join(' · ')};
}
function marginBadge(row) {
  const note=marginInfo(row);
  if (note.label) return `<span class="margin-flag" title="${esc(note.detail)}">${note.label}</span>`;
  if (row.metrics.margin===null) return `<div class="sub margin-missing">${note.detail}</div>`;
  return '';
}
function marginDetail(row) {
  const note=marginInfo(row);
  if (!note.label) return `<p class="margin-info">${activePeriod()} 天 · ${note.detail}</p>`;
  return `<div class="margin-info has-margin"><b>${note.label}</b> · ${note.total}
    <div>${note.last}</div></div>`;
}
function focusPanel(row) {
  const m=row.metrics;
  const shortHistory=row.start && Date.parse(snap.capturedAt)-row.start<state.period*86400000;
  const note=[shortHistory?'项目始于 '+china(row.start).slice(0,10):'',lag(m)].filter(Boolean).join(' · ');
  return `<div class="focus-top">
    <button data-open="${row.id}" class="person" title="查看带单详情"><strong>${esc(row.name)}</strong>${badge(row.id)}<span class="tag">${esc(types[row.type]||'其他')}</span></button>
    <div class="arrows"><button data-step="-1" aria-label="上一名">‹</button><button data-step="1" aria-label="下一名">›</button></div>
  </div>
  <div class="roi"><span>${state.period} 天收益率</span><b class="${tone(m.roi)}">${percent(m.roi)}</b><span class="warning-text">${note}</span></div>
  ${m.margin?.count?`<div class="margin-focus">${marginBadge(row)} ${marginInfo(row).total}</div>`:''}
  ${makePlot(m,true)}
  <div class="bottom-line"><span>最大回撤 <b>${fmt(m.mdd)}%</b></span>${hasOpeningData(row)?`<button class="link" data-review="${row.id}">风格点评</button>`:'<span>无开仓数据，不评价</span>'}<button class="link" data-open="${row.id}">查看详情 →</button></div>`;
}
const barsPerGroup=10;
const groupStart=rank=>Math.floor((rank-1)/barsPerGroup)*barsPerGroup;
function overview() {
  const total=rows.reduce((s,r)=>s+r.aum,0);
  const part=rows.slice(0,3).reduce((s,r)=>s+r.aum,0);
  const groups={};
  for (let i=0;i<rows.length;i+=barsPerGroup) groups[i]=`${i+1}–${Math.min(i+barsPerGroup,rows.length)} 名`;
  const bars=rows.map(r=>`<button class="bar" data-select="${r.id}" aria-label="第 ${r.rank} 名，${esc(r.name)}，${fmt(r.aum)} USDT" title="${esc([r.name,types[r.type],strategy(r.id)].filter(Boolean).join(' '))} · ${fmt(r.aum)} USDT">
    <span class="column" style="height:${r.aum/(rows[groupStart(r.rank)].aum||1)*100}%"><b>${fmt(r.aum/10000,1)}</b></span>
    <span class="bar-name">${esc(r.name)}</span><span class="bar-num">#${r.rank}</span>${badge(r.id)}
  </button>`).join('');
  return `<section class="panel overview"><div class="summary">
    <div class="eyebrow"><i></i>币安项目榜 · ${rows.length} 个项目${snap.futures.minOrders30d?' · 近 30 天有交易':''}</div>
    <div class="headline"><div><h1>项目总资产合计（AUM）</h1><div class="big">${fmt(total/10000)}<small>万 USDT</small></div></div>
    <div class="share">前三占比 <strong>${total?fmt(part/total*100,1)+'%':'—'}</strong></div></div>
    <div class="bars">${bars}</div>
    <div class="bottom-line"><span><i class="key"></i>万 USDT · 柱高按组缩放</span>
      ${rows.length>barsPerGroup?segment('range',groups,0):'<span>点击柱形查看收益曲线</span>'}</div>
  </div><aside id="focus"></aside></section>`;
}
function selectRow(id) {
  const row=rows.find(r=>r.id===id) || rows[0];
  state.selected=row.id;
  const start=groupStart(row.rank);
  document.querySelectorAll('[data-select]').forEach((el,i)=>{
    el.hidden=i<start || i>=start+barsPerGroup;
    el.setAttribute('aria-pressed',el.dataset.select===row.id);
  });
  document.querySelectorAll('[data-key="range"]').forEach(el=>el.setAttribute('aria-pressed',Number(el.dataset.value)===start));
  $('#focus').innerHTML=focusPanel(row);
  interactive(row.metrics.series);
  updateUrl();
}
function formatTerms(terms) {
  const amount=terms?.fixedAmountMin, ratio=terms?.fixedRatioMin, rate=terms?.profitSharingRate;
  const number=value=>value==null?'—':value.toLocaleString('en-US',{maximumFractionDigits:8});
  const minimum=amount===ratio ? number(amount) : `定额 ${number(amount)} · 定比 ${number(ratio)}`;
  return {minimum,share:rate==null?'—':number(rate)+'%'};
}
function termsLine(row) {
  const {minimum,share}=formatTerms(row.copyTerms);
  return `<div class="copy-terms" title="最低跟单金额（USDT） · 抽成比例为盈利分润率">
    <span>最低<span class="terms-label">跟单</span> <b>${minimum}</b></span><span>抽成 <b>${share}</b></span>
  </div>`;
}
function table() {
  const prior=board(previous);
  const title=page()==='monthly' ? state.month.replace('-',' 年 ')+' 月 · 项目规模榜' : '项目规模榜';
  const desc=previous?'名次变化对比 '+previous.date:'首次记录';
  const rowsHtml=rows.map(r=>{
    const m=r.metrics;
    return `<tr data-open="${r.id}">
      <td><div class="rank"><span>${r.rank}</span>${rankChange(r,prior)}</div></td>
      <td><button class="name" data-open="${r.id}" title="${esc(r.name)}"><span class="nickname">${esc(r.name)}</span>${badge(r.id)}</button><div class="sub">${esc(types[r.type]||'其他')}${r.id===snap.futures.pinnedId || r.id===snap.futures.projectPinnedId?' · 固定观察':''}<span>${fmt(r.count,0)} / ${fmt(r.capacity,0)} 人</span></div>${termsLine(r)}${marginBadge(r)}</td>
      <td class="amount"><b>${fmt(r.aum,0)}</b><div class="track"><i style="width:${r.aum/(rows[0].aum||1)*100}%"></i></div><span class="balance-small">本人 ${fmt(r.marginBalance)}</span></td>
      <td class="own-balance">${fmt(r.marginBalance)}</td>
      <td class="trend">${makePlot(m)}${lag(m)?`<small class="warning-text">${lag(m)}</small>`:''}</td>
      <td class="${tone(m.roi)}"><b>${percent(m.roi)}</b></td>
      <td>${fmt(m.mdd)}%</td>
      <td class="${tone(m.pnl)}">${signed(m.pnl,0)}</td>
      <td class="${tone(m.copierPnl)}">${signed(m.copierPnl,0)}</td>
      <td class="chevron">›</td>
    </tr>`;
  }).join('');
  return `<section class="panel ranking">
    <div class="section-head"><div><h2>${title}</h2>
      <p>${desc} · 同一带单员的不同项目分别排名 · 金额单位 USDT</p></div>
      <button class="outline" id="download"><svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M10 2v11m-4-4 4 4 4-4M3 13v4h14v-4"/></svg>导出 CSV</button>
    </div>
    <div class="scroll"><table class="leaders">
      <thead><tr><th>排名</th><th>带单员 / 跟单人数</th><th>${aumLabel} ↓</th><th title="币安披露的该项目带单保证金余额（USDT）">本人带单余额</th><th>收益走势</th><th>${state.period} 天收益率</th><th>最大回撤</th><th>带单盈亏</th><th>跟单者盈亏</th><th></th></tr></thead>
      <tbody>${rowsHtml}</tbody>
    </table></div>
    <div class="fine">点击行查看各周期业绩和币安原页。规模、人数、最低跟单金额和抽成比例均取自快照时点。抽成为带单员的盈利分润比例。未取得的数据以“—”显示。${rows[0].metrics.margin===undefined?'该快照未采集保证金转入记录。':'“补保证金”指近 '+state.period+' 天内带单账户追加转入 USDT，转入原因未知。点击行查看累计金额和最近一笔。'}</div>
  </section>`;
}
const histories=new Map();
async function loadHistory(row,element) {
  const monthly=page()==='monthly';
  const key=monthly?'monthly':snap.date.slice(0,7);
  if (!histories.has(key)) histories.set(key,await get('history/'+key));
  if (!element.isConnected) return;
  const points=histories.get(key).filter(p=>p.date<=snap.date).reverse();
  const body=points.map(point=>{
    const market=point.futures;
    const ids=market.boards.aum.projects;
    const i=ids.indexOf(row.id);
    const p=market.profiles[ids[i]];
    return `<tr><td><button class="link" data-snapshot="${point.date}" data-id="${ids[i]||''}">${point.date}</button></td>
      <td>${p?'第 '+(i+1)+' 名':'未上榜'}</td><td>${fmt(p?.aum)}</td><td>${fmt(p?.marginBalance)}</td><td>${fmt(p?.count,0)}</td></tr>`;
  }).join('');
  element.innerHTML=`<h3>${monthly?'历月':'当月每日'}上榜记录 <small>截至 ${snap.date}</small></h3>
    <div class="scroll"><table><thead><tr><th>快照日期</th><th>名次</th><th>${aumLabel}</th><th>本人带单余额</th><th>跟单人数</th></tr></thead><tbody>${body}</tbody></table></div>`;
}
function showProfile(id) {
  const row=rows.find(r=>r.id===id);
  const modal=$('#profile');
  const {minimum,share}=formatTerms(row.copyTerms);
  const fields=[[aumLabel,fmt(row.aum)],['本人带单余额',fmt(row.marginBalance)],['跟单人数',fmt(row.count,0)+' / '+fmt(row.capacity,0)],
    ['最低跟单金额（USDT）',minimum],['抽成比例',share]];
  modal.innerHTML=`<div class="section-head"><div><div class="eyebrow">合约 · ${esc(types[row.type]||'其他')} · 第 ${row.rank} 名</div><h2 id="profile-name">${esc(row.name)}${badge(id)}</h2></div>
    <button aria-label="关闭" id="close">×</button></div>
    <div class="stats">${fields.map(([label,value])=>`<div>${label}<b>${value}</b></div>`).join('')}</div>
    ${marginDetail(row)}
    <div class="scroll"><table><thead><tr><th>周期</th><th>收益率</th><th>最大回撤</th><th>带单盈亏</th><th>跟单者盈亏</th><th>走势</th></tr></thead>
      <tbody>${(page()==='style'?[90]:periods).map(n=>{
        const m=row.windows[n];
        return `<tr class="${activePeriod()===n?'active':''}"><td>${n} 天</td><td class="${tone(m.roi)}">${percent(m.roi)}</td><td>${fmt(m.mdd)}%</td><td class="${tone(m.pnl)}">${signed(m.pnl)}</td><td class="${tone(m.copierPnl)}">${signed(m.copierPnl)}</td><td>${makePlot(m)}</td></tr>`;
      }).join('')}</tbody></table></div>
    <div class="fine">快照 ${snap.date} · ${row.windows[30].orders?'近 30 天交易 '+fmt(row.windows[30].orders.total,0)+' 笔 · ':''}${row.start?'项目始于 '+china(row.start).slice(0,10)+' · ':''}金额单位 USDT · 项目 ID ${row.id} <span class="warning-text">${lag(row.metrics)}</span></div>
    ${page()!=='style'&&hasOpeningData(row)?`<div class="review-link"><button class="link" data-review="${row.id}">查看带单风格与跟单判断 →</button></div>`:''}
    ${tagEditor(id)}
    <div id="history"></div>
    <div class="modal-foot"><button class="link" data-chart="${row.id}">在主图查看曲线 ↑</button>${external(official(row.id),'币安项目详情')}</div>`;
  modal.showModal();
  if (!local) {
    const element=$('#history');
    loadHistory(row,element).catch(()=>{element.textContent='暂时无法读取上榜记录';});
  }
  $('#close').onclick=()=>modal.close();
}
function download() {
  const csv=[['快照日期','市场','榜单','排序指标','名次','带单员','手动策略标记','类型','币安项目','项目总资产(USDT)','本人带单余额(USDT)','跟单人数','跟单人数上限','定额最低跟单金额(USDT)','定比最低跟单金额(USDT)','抽成比例(%)','周期(天)','收益率(%)','最大回撤(%)','带单盈亏(USDT)','跟单者盈亏(USDT)','周期内补保证金','已核实转入笔数','已核实转入金额(USDT)','最近转入(北京时间)','最近转入金额(USDT)','近30天交易笔数']];
  for (const r of rows) {
    const m=r.metrics;
    const a=m.margin;
    csv.push([snap.date,'合约','项目榜',aumLabel,r.rank,r.name,strategy(r.id),types[r.type],official(r.id),r.aum,r.marginBalance,r.count,r.capacity,
      r.copyTerms?.fixedAmountMin,r.copyTerms?.fixedRatioMin,r.copyTerms?.profitSharingRate,state.period,m.roi,m.mdd,m.pnl,m.copierPnl,
      marginInfo(r).status,a?.count,a?.amount,a?.lastAt?china(a.lastAt):'',a?.lastAmount,r.windows[30].orders?.total]);
  }
  saveCsv(csv,[snap.date,'futures','projects','aum',state.period+'D'].join('_'));
}
function saveCsv(csv,name) {
  const encode=v=>'"'+(typeof v==='string' && /^[\s]*[=+\-@]/.test(v)?"'":'')+String(v??'').replaceAll('"','""')+'"';
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob(['\ufeff'+csv.map(line=>line.map(encode).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
  a.download=name+'.csv';
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}

const venues={binance:'币安',okx:'OKX'};
let venue=opt('venue',['all',...Object.keys(venues)]);
function marketUrl(r) {
  const id=encodeURIComponent(r.id);
  if (r.venue==='binance') return source+'/lead-details/'+id+'?timeRange=90D';
  return 'https://www.okx.com/zh-hans/copy-trading/account/'+id+'?tab=swap';
}
function marketRows(platforms) {
  return Object.keys(venues).flatMap(key=>(platforms[key]?.rows||[]).map((r,i)=>({
    ...r,venue:key,position:i+1,capturedAt:platforms[key].capturedAt,stale:platforms[key].stale
  }))).sort((a,b)=>b.aum-a.aum).map((r,i)=>({...r,rank:i+1}));
}
function marketsPage() {
  if (!local) {
    const params=new URLSearchParams();
    if (state.date!==index.latest) params.set('date',state.date);
    if (venue!=='all') params.set('venue',venue);
    history.replaceState(null,'',location.pathname+(params.size?'?'+params:'')+'#markets');
  }
  const data=snap.futures.platforms;
  if (!data) return '<section class="panel about"><h2>这一天尚未采集跨平台榜单</h2><p>请切换到有记录的日期。</p></section>';
  const ranked=marketRows(data);
  const choices=Object.fromEntries(Object.entries({all:'全部平台',...venues}).map(([key,label])=>
    [key,label+' '+(key==='all'?ranked.length:data[key]?.rows.length??0)]));
  const visible=ranked.filter(r=>venue==='all'||venue===r.venue);
  const times=Object.entries(venues).map(([key,name])=>{
    const info=data[key];
    return `<span class="${!info||info.stale?'warning-text':''}">${name} ${info?(info.stale?'沿用 '+china(info.capturedAt):china(info.capturedAt).slice(11)):'暂无数据'}</span>`;
  });
  const body=visible.map(r=>`<tr>
    <td><div class="rank"><span>${r.rank}</span></div></td>
    <td><a class="market-name" href="${marketUrl(r)}" target="_blank" rel="noopener noreferrer" title="${esc(r.name)} · 打开平台原页">${esc(r.name)} ↗</a>
      <div class="sub"><b class="venue-${r.venue}">${venues[r.venue]}</b> · 站内第 ${r.position} 名${r.stale?' · 上次记录':''}</div></td>
    <td><b>${fmt(r.aum,0)}</b><div class="track"><i style="width:${100*r.aum/(ranked[0].aum||1)}%"></i></div><span class="balance-small">本人 ${r.balance==null?'—':fmt(r.balance)}</span></td>
    <td class="own-balance">${r.balance==null?'<span class="sub">—</span>':fmt(r.balance)}</td>
    <td>${fmt(r.count,0)}</td>
    <td class="${tone(r.roi)}"><b>${percent(r.roi)}</b></td>
    <td class="${tone(r.pnl)}">${signed(r.pnl)}</td>
    <td>${r.mdd==null?'—':fmt(r.mdd)+'%'}</td>
    <td>${r.winRate==null?'—':fmt(r.winRate)+'%'}</td>
  </tr>`).join('');
  return `<section class="panel ranking markets">
    <div class="section-head"><div><h2>跨平台合约带单总榜</h2>
      <p>币安 ${data.binance?.rows.length??0} 位 · OKX ${data.okx?.rows.length??0} 位 · 近 90 天业绩</p></div>
      <button class="outline" id="market-csv" ${visible.length?'':'disabled'}>导出 CSV</button></div>
    <div class="market-filters">${segment('venue',choices,venue)}<div class="market-times">采集时间（北京）${times.join('')}</div></div>
    <div class="scroll"><table><thead><tr><th>总排名</th><th>带单员 / 平台</th><th>${aumLabel} ↓</th><th>本人带单余额</th><th>跟单人数</th><th>90 天收益率</th><th>90 天盈亏</th><th>最大回撤</th><th>胜率</th></tr></thead>
    <tbody>${body||'<tr><td colspan="9">该平台暂时没有可用记录。</td></tr>'}</tbody></table></div>
    <div class="fine">币安与 OKX 的金额均以 USDT 计。各平台的业绩和风险统计口径有差异。“—”表示未公开或未取得。点击带单员查看平台原页。<a href="#about">数据口径</a></div>
  </section>`;
}
function downloadMarkets() {
  const csv=[['快照日期','采集时间(北京)','数据状态','总排名','平台','站内名次','带单员','规模币种',aumLabel,'本人带单余额','跟单人数','90天收益率(%)','90天盈亏','最大回撤(%)','胜率(%)','平台原页']];
  for (const r of marketRows(snap.futures.platforms)) {
    if (venue!=='all' && r.venue!==venue) continue;
    csv.push([snap.date,china(r.capturedAt),r.stale?'沿用上次':'本次',r.rank,venues[r.venue],r.position,r.name,
      'USDT',r.aum,r.balance,r.count,r.roi,r.pnl,r.mdd,r.winRate,marketUrl(r)]);
  }
  saveCsv(csv,snap.date+'_markets_'+venue+'_90D');
}

const fullSorts={aum:'总资产从高到低',roi:'收益率从高到低',mdd:'回撤从低到高',copierPnl:'跟单者盈亏从高到低'};
let cachedFull;
let fullDate=page()==='full'?qs.get('date'):null;
let fullType=opt('type',['all',...Object.keys(types)]),fullSort=opt('sort',Object.keys(fullSorts));
async function fullDay(date) {
  if (!date) return {};
  if (cachedFull?.date===date) return cachedFull;
  const data=local?window.embeddedFull:await get('full/'+date);
  if (data.date!==date || data.platform!=='binance' || data.period!==90 ||
      !Array.isArray(data.projects) || data.projects.length!==data.fullCount)
    throw Error('满员榜快照不匹配');
  cachedFull=data;
  return data;
}
function fullSummary(projects) {
  const median=key=>{
    const values=projects.map(p=>p[key]).sort((a,b)=>a-b);
    const mid=Math.floor(values.length/2);
    return !values.length?null:values.length%2?values[mid]:(values[mid-1]+values[mid])/2;
  };
  const known=projects.filter(p=>p.copierPnl!=null);
  return {
    traders:new Set(projects.map(p=>p.traderId)).size,
    aum:projects.reduce((sum,p)=>sum+p.aum,0),
    roi:median('roi'),mdd:median('mdd'),
    profitable:known.filter(p=>p.copierPnl>0).length,known:known.length
  };
}
function fullPage() {
  if (!snap.date) return '<section class="panel about"><h2>暂无币安满员榜快照</h2><p>首次采集成功后显示，每天更新一次。</p></section>';
  if (!local) {
    const params=new URLSearchParams();
    if (fullDate) params.set('date',fullDate);
    if (fullType!=='all') params.set('type',fullType);
    if (fullSort!=='aum') params.set('sort',fullSort);
    history.replaceState(null,'',location.pathname+(params.size?'?'+params:'')+'#full');
  }
  const projects=type=>snap.projects.filter(p=>type==='all'||p.type===type);
  const choices=Object.fromEntries(Object.entries({all:'全部',PUBLIC:'公域',PRIVATE:'私域',SIGNAL:'信号'})
    .map(([key,title])=>[key,title+' '+projects(key).length]));
  rows=projects(fullType).sort((a,b)=>{
    const x=a[fullSort],y=b[fullSort];
    if (x==null || y==null) return Number(x==null)-Number(y==null);
    return fullSort==='mdd'?x-y:y-x;
  });
  const stats=fullSummary(rows);
  const body=rows.map((r,i)=>`<tr data-open="${r.id}">
    <td><div class="rank"><span>${i+1}</span></div></td>
    <td><button class="name" data-open="${r.id}" title="查看 ${esc(r.name)} 的收益与回撤"><span class="nickname">${esc(r.name)}</span>${badge(r.id)}</button>
      <div class="sub">${esc(types[r.type]||'其他')}<span>${fmt(r.count,0)} / ${fmt(r.capacity,0)} 人</span></div></td>
    <td><b>${fmt(r.aum,0)}</b></td>
    <td class="${tone(r.roi)}"><b>${percent(r.roi)}</b></td>
    <td>${makePlot(r)}</td><td>${fmt(r.mdd)}%</td>
    <td>${r.winRate==null?'—':fmt(r.winRate)+'%'}</td>
    <td class="${tone(r.pnl)}">${signed(r.pnl,0)}</td>
    <td class="${tone(r.copierPnl)}">${signed(r.copierPnl,0)}</td><td class="chevron">›</td>
  </tr>`).join('');
  return `<section class="panel ranking full-board">
    <div class="section-head"><div><h2>币安满员带单员</h2>
      <p>每日更新一次 · 北京时间 <span class="full-date">${snap.date} </span>${china(snap.capturedAt).slice(11)}</p>
      <p>币安合约榜共 ${fmt(snap.marketTotal,0)} 个项目，隐藏满员后剩 ${fmt(snap.openTotal,0)} 个，满员 ${snap.fullCount} 个。</p></div>
      <button class="outline" id="full-csv" ${rows.length?'':'disabled'}>导出 CSV</button></div>
    <div class="market-filters">${segment('fullType',choices,fullType)}
      <select id="full-sort" aria-label="满员项目排序">${options(fullSorts,fullSort)}</select></div>
    <div class="full-stats">
      <div>带单员 / 满员项目<b>${stats.traders} 位 · ${rows.length} 个</b></div>
      <div>总资产（万 USDT）<b>${fmt(stats.aum/10000)}</b></div>
      <div><span>90 天</span>收益率中位数<b class="${tone(stats.roi)}">${percent(stats.roi)}</b></div>
      <div><span>90 天</span>最大回撤中位数<b>${stats.mdd==null?'—':fmt(stats.mdd)+'%'}</b></div>
      <div><span>90 天</span>跟单者盈利项目<b>${stats.known?stats.profitable+' / '+stats.known:'—'}</b></div>
    </div>
    <div class="scroll"><table class="leaders">
      <thead><tr><th>排序</th><th>带单员 / 跟单人数</th><th>${aumLabel}</th><th>90 天收益率</th><th>收益走势</th><th>最大回撤</th><th>胜率</th><th>带单盈亏</th><th>跟单者盈亏</th><th></th></tr></thead>
      <tbody>${body||'<tr><td colspan="10" class="empty">该日期没有符合条件的满员项目。</td></tr>'}</tbody>
    </table></div>
    <div class="fine">点击项目查看收益曲线与回撤。带单员按关联项目去重，业绩按满员项目分别统计，金额单位 USDT。满员状态仅代表采集时点。<a href="#about">数据口径</a></div>
  </section>`;
}
function showFullProfile(id) {
  const r=rows.find(p=>p.id===id);
  const risk=dailyRisk(r.series,r.start,snap.capturedAt);
  const modal=$('#profile');
  const chart=drawdownChart({...r,metrics:r});
  modal.innerHTML=`<div class="section-head"><div><div class="eyebrow">币安合约 · ${esc(types[r.type]||'其他')} · 满员 ${fmt(r.count,0)} / ${fmt(r.capacity,0)}</div>
    <h2 id="profile-name">${esc(r.name)}${badge(id)}</h2></div><button aria-label="关闭" id="close">×</button></div>
    <div class="stats"><div>90 天收益率<b>${percent(r.roi)}</b></div><div>最大回撤<b>${fmt(r.mdd)}%</b></div>
    <div>最差单日收益<b>${percent(risk.worst)}</b></div><div>单日跌幅 ≥ 10%<b>${risk.n?risk.drops+' / '+risk.n+' 天':'—'}</b></div>
    <div>跟单者盈亏（USDT）<b>${signed(r.copierPnl)}</b></div></div>
    <div class="ins-detail full-chart">${chart||makePlot(r,true)}</div>
    <div class="fine">快照 ${snap.date} · ${r.start?'项目始于 '+china(r.start).slice(0,10)+' · ':''}单日收益仅比较有连续数据的完整 UTC 日。曲线回撤按样本点估算，最大回撤取币安公布值。</div>
    <div class="modal-foot">${external(official(id,90),'币安项目详情')}</div>`;
  modal.showModal();
  if (!chart) interactive(r.series);
  $('#close').onclick=()=>modal.close();
}
function downloadFull() {
  const csv=[['快照日期','采集时间(北京)','平台','带单员','类型','跟单人数','跟单人数上限',aumLabel+'(USDT)','90天收益率(%)','最大回撤(%)','胜率(%)','带单盈亏(USDT)','跟单者盈亏(USDT)','项目原页']];
  for (const r of rows) csv.push([snap.date,china(snap.capturedAt),'币安',r.name,types[r.type],r.count,r.capacity,r.aum,
    r.roi,r.mdd,r.winRate,r.pnl,r.copierPnl,official(r.id,90)]);
  saveCsv(csv,snap.date+'_binance_full_'+fullType+'_90D');
}

function about() {
  return `<section class="panel about">
    <div class="eyebrow"><i></i>数据与更新</div><h1>数据口径</h1>
    <h3>币安满员榜</h3><p>按北京时间每天采集一次，覆盖币安公开列出的公域、私域和信号合约项目。当前跟单人数达到或超过有效上限才计入，上限必须为正数。独立于日榜的 20 个席位、固定观察、排除名单和交易笔数要求。满员状态可能随时变化。</p>
    <p>带单员按币安的合约项目关联去重。项目数、总资产、收益率与最大回撤中位数均按筛选后的满员项目计算。跟单者盈利项目仅统计跟单者盈亏大于零的项目，分母只含披露该指标的项目。业绩使用近 90 天数据，新项目可能不足 90 天。采集失败时保留最近记录和原日期。</p>
    <h3>跨平台总榜</h3><p>选取币安 20 位、OKX 10 位合约带单员，按项目总资产（AUM）合并排序。筛选平台后保留总名次。币安每位带单员取项目总资产最高的合格项目，沿用日榜的交易笔数要求和排除名单，总榜不设固定席位。OKX 取永续合约 AUM。不同平台同名不会自动合并。</p>
    <p>币安与 OKX 的金额均以 USDT 计。业绩使用各平台 90 天窗口，胜率和回撤的定义可能不同。OKX 余额取交易员带单资产。未公开或未取得的余额不按零处理。单个平台采集失败时，保留上一次成功记录并注明时间。</p>
    <h3>最近更新</h3><p>${china(index.capturedAt)}（北京时间），自 ${index.days[0]} 起记录，共 ${index.days.length} 个采集日。${local?'当前为离线快照，仅含下载时的最新记录。':'GitHub 每小时第 17、47 分钟计划检查榜单，另按批次预排后续 12 小时的检查。距上次采集不足 50 分钟时跳过，通常每小时更新一次。调度可能延迟，采集不完整时保留上次成功数据。'}</p>
    <h3>规模和名次</h3><p>自 2027 年 1 月 2 日起，币安项目榜固定观察只保留「Alpha猎手2026」公域。该项目计入 20 个名额，其余按规模补齐，所有项目按实际规模排序。</p>
    <p>币安项目榜和跨平台总榜的币安部分均排除「btc猥琐发育别浪」「爽翻翻」及其关联合约项目。「爽翻天」仅排除私域，公域仍可参选。2026 年 12 月 31 日前的项目榜保留当日 10 个名额。</p>
    <p>自 2026 年 12 月 31 日起，币安项目榜和跨平台总榜的币安部分只纳入近 30 天至少有 1 笔交易的合约项目，以币安 30 天业绩中的交易总笔数为准。固定观察项目也适用。零交易项目暂不入榜，按规模顺延补位，恢复交易后可重新参选。切换业绩周期不会改变筛选条件。此前快照保留原名单。</p>
    <p>项目榜按币安披露的项目总资产（AUM）从高到低排序，单位为 USDT。保留满员项目，关闭智能筛选。前三占比为前三个项目的 AUM 之和除以当期全部上榜项目的 AUM 合计。柱高按每组最大值缩放，跨组比较请看柱顶金额。切换分组不影响合计和占比。</p>
    <p>本人带单余额取自币安项目详情的带单保证金余额（marginBalance），仅指该合约项目，单位为 USDT。它是采集时点的余额，切换业绩周期不会改变。未采集或币安未披露时显示“—”。规模榜和项目详情的更新时间可能略有差异。</p>
    <p>最低跟单金额取自币安项目详情，单位为 USDT。定额、定比两种跟单模式的门槛相同时合并显示，不同时分别列出。抽成比例为带单员从跟单盈利中获得的分润比例。两项均以当期快照为准，历史未采集或未披露时显示“—”。实际跟单条件以币安确认页为准。</p>
    <p>币安日榜、风格点评和月度归档均按合约项目 ID 排名和追踪历史。同一带单员的公域、私域和信号项目分别列出。</p>
    <h3>补保证金备注</h3><p>从快照采集时刻往前滚动计算所选天数，7 天即 168 小时。仅统计币安公开转账记录中转入该带单账户的追加资金（LEAD_DEPOSIT，USDT）。排除初始投入、手续费充值和跟单者资金，转出不抵扣。金额为累计转入，无法据此判断是否因亏损追加或分配给某个仓位。</p>
    <p>标注“至少”时，笔数与金额仅含已核实的部分。私域、未取得记录和未采集转账的历史快照均无法确认是否转入。备注按合约项目分别统计，不影响排名。</p>
    <h3>风格与跟单判断</h3><p>每个合约项目单独判断，公域、私域不共用结论。只评价近 90 天内有可核实开仓记录的项目。样本需能核对开仓时间、品种、方向、开仓均价和峰值持仓量。未取得记录或只有窗口前开出的旧仓时显示“不评价”，不沿用旧点评。已有开仓数据但尚未撰写点评时显示“待点评”。</p>
    <p>跟单偏好默认“均衡”，兼顾交易优势、回撤修复和执行难度。“稳健”优先控制回撤与资金占用。“进取”接受更大的净值波动，更重视入场逻辑与执行效率。切换偏好时，只改变跟单判断与理由。实际回撤、风险风格、开仓评价和马丁标记保持一致。</p>
    <p>评价采用注明日期的近 90 天资料，不足 90 天按实际记录。滚动数据随采集更新，文字结论保留评价日期。交易活跃或曾经快速回本都不能单独证明长期盈利能力。</p>
    <p>风险风格综合考虑回撤深度、急跌频率、同向仓位重叠和逆势加仓。由相对克制、偏进取、激进到极度激进，表示观察到的风险依次增大。资料不足时单独说明。开仓评价侧重仓位分配和退出纪律，不能由已平仓胜率推断入场时机。</p>
    <p>“优先考虑”表示相同偏好下值得先比较，仍需满足文中的跟单条件。“可试跟”适合在限定的风险额度内验证。“先做模拟”表示需要先核实执行偏差或观察策略持续性。“不建议跟”表示与所选偏好不符，或仓位风险过大。以上是定性判断，不能保证收益或限制最大损失。</p>
    <h3>90 天风险数据</h3><p>胜率按币安盈利笔数除以总笔数计算，0 笔留空。交易量占比不能代表持仓权重。“其他”合并前四个品种以外的交易量。项目不足 90 天时，频率按已运行天数向上取整估算。</p>
    <p>日均至少 10 笔为交易密集，至少 1 笔为交易较频繁，不足 0.25 笔为交易稀疏，其余称为间歇交易。至少 10 笔且胜率达到 80% 标为高胜率，最大回撤达到 50% 标为深度回撤。以上均为本站描述标准。</p>
    <p>仓位历史最多读取 5 页共 500 条。按 UTC 日期筛选最近 90 天内全部平仓的记录，按仓位 ID 去重。一个仓位可含多笔成交，未平和部分平仓均不计。至少 5 个样本才归纳持仓习惯。持仓时长中位数不足 24 小时称持仓偏短，达到 24 小时称持仓偏长，多单或空单按个数占比达到 65% 称偏多或偏空。</p>
    <p>在每个样本新仓开仓时，检查其余样本是否仍有同向仓位存续。已在期初持有的旧仓也可能与新仓重叠。平仓和开仓同一时刻不计重叠。同时持仓峰值是这些开仓时点中可见的最大持仓数。未平仓和未公开的仓位可能导致低估。同向重叠本身不能证明马丁。</p>
    <p>收益路径使用币安 90 天累计收益率序列。将各点换算为 1 加累计收益率后，按峰值到后续低点的最大相对跌幅标出回撤区间，恢复日是此后首次达到原峰值的样本日。曲线与实时指标可能异步，回撤统计以币安披露为准。曲线日期按 UTC，个案成交按北京时间。</p>
    <p>单日变化按相邻两日净值之比减 1 计算，排除项目启动前、日期不连续和采集当天的未完成数据。跌幅达到 10% 的天数与可比较的天数一起显示。相关性只采用共同日期的日变化计算 Pearson 系数，不能推断交易指令相同。</p>
    <p>从窗口首个可用净值起算，严格超过此前高点才算创新高。回撤至少 10% 的天数按当日净值与截至当日的最高值比较，区别于单日跌幅。连续低于前高的天数在收复前高或数据中断时重新计数，包含期末仍未收复的区间。</p>
    <h3>策略标记</h3><p>“马丁”表示人工确认，“疑似马丁”表示公开成交曾多次出现浮亏时放大仓位，尚无法确认交易规则。未标记表示没有标注。标签由人工维护，币安未提供策略认证。点名字可看依据或在本机修改。</p>
    <p>标签按合约项目 ID 匹配，复盘时也显示当前标记。自动更新不会改动${external(repo+'/blob/main/docs/'+manualPath,'共享名单')}。本机选择优先，选择“沿用共享名单”可恢复默认显示。</p>
    <h3>周期和历史</h3><p>规模与人数为采集时点值。收益率、最大回撤、带单及跟单者盈亏取自币安的 7、30、90、180、365 天窗口。曲线来自各期 ROI 序列。项目可能不满一个完整周期，个别序列会滞后。缺失值显示为 “—”。</p>
    <p>北京时间每个自然日保留最后一份完整快照。月榜使用当月最后一个有记录的日期，月内持续更新。日榜对比上一采集日，月榜对比上一归档月。“新进”仅代表上期未入选。缺少记录的日期不作推算。</p>
    <h3>来源与文件</h3><div class="links">${external(source,'币安合约')}${external(repo+'/actions/workflows/pages.yml','更新日志')}${external(repo+'/tree/main/docs/data/months','月榜 JSON')}</div>
    <p>本站为独立数据观察项目，不代表币安。跟单交易可能造成本金损失，历史排名不构成投资建议。</p>
  </section>`;
}
function controls(monthly) {
  const monthDays=index.days.filter(d=>d.startsWith(state.month));
  const dates=Object.fromEntries(Object.keys(index.months).reverse().map(m=>[m,m.replace('-',' 年 ')+' 月']));
  const pending=state.month===today().slice(0,7);
  return (monthly?`<div class="month-head">
    <select id="month" aria-label="归档月份">${options(dates,state.month)}</select>
    <strong>${pending?'本月更新中':'历史归档'}</strong>
    <span>取 ${snap.date} 榜单 · 当月已记录 ${monthDays.length} 天</span>
    <button class="link" id="go-day">查看当日 →</button>
  </div>`:'')+`<div class="filters">
    ${page()==='style'?`<div class="fit-control"><span>跟单偏好</span>${segment('fit',followStyles,state.fit)}</div>`:`<div class="periods"><span>业绩周期</span>${segment('period',Object.fromEntries(periods.map(n=>[n,n+'天'])),state.period)}</div>`}
  </div>`;
}
function showError(error) {
  console.error(error);
  $('#content').innerHTML='<section class="panel about">无法加载完整榜单。<button class="link" id="retry">重新加载</button></section>';
  $('#retry').onclick=()=>location.reload();
}
const isOverdue=()=>Date.now()-Date.parse(index.capturedAt)>3*3600000;
function showFreshness() {
  const warning=$('#warning');
  if (page()==='full') {
    const latest=index.fullDays?.at(-1);
    const missing=latest && latest<today();
    $('#asof .dot')?.classList.toggle('amber',!!missing || snap.date!==latest);
    warning.textContent=missing
      ? (local?'离线满员榜截至 '+latest+'，可重新下载最新版本。':'今日满员榜尚未更新，最近一次成功采集为 '+latest+'。')
      :'';
    return;
  }
  const overdue=isOverdue();
  $('#asof .dot')?.classList.toggle('amber',overdue || snap.date!==index.latest);
  warning.textContent=overdue
    ? (local?'离线快照已超过 3 小时，可重新下载最新版本。':'最新快照已超过 3 小时。上次采集于 '+china(index.capturedAt)+'（北京时间）。 ')
    :'';
  if (overdue && !local) {
    const link=document.createElement('a');
    link.href=repo+'/actions';
    link.textContent='查看更新日志 ↗';
    link.target='_blank';
    link.rel='noopener';
    warning.append(link);
  }
  if (tagsUnavailable) warning.append(' 共享策略名单暂不可用，仅显示本机标记。');
}
let checking=false,lastCheck=0;
async function checkNewSnapshot() {
  if (local || document.hidden || !snap || checking || $('#profile').open) return;
  showFreshness();
  if (Date.now()-lastCheck<60_000) return;
  checking=true;
  lastCheck=Date.now();
  try {
    const next=await get('index',Math.floor(lastCheck/60_000));
    const newFull=(next.fullDays?.at(-1)||'')>(index.fullDays?.at(-1)||'');
    const newHourly=Date.parse(next.capturedAt)>Date.parse(index.capturedAt);
    if (!newHourly && !newFull) return;
    // 新快照可能晚于索引发布。先验证文件，失败时下轮仍能发现新日期。
    if (page()==='full' && newFull && !fullDate) await fullDay(next.fullDays.at(-1));
    if ($('#profile').open) return;
    let data;
    if (page()!=='full' && newHourly) {
      data=await get('days/'+next.latest,next.capturedAt);
      // 静态资源分批更新时保留当前页面，等索引和快照匹配再切换。
      if (data.date!==next.latest || data.capturedAt!==next.capturedAt ||
          !data.futures?.boards?.aum?.projects?.length || $('#profile').open) return;
    }
    if (!newHourly) {
      index.fullDays=next.fullDays;
      if (page()==='full') await render();
      return;
    }
    if (state.date===index.latest) state.date=next.latest;
    if (state.month===index.latest.slice(0,7)) state.month=next.latest.slice(0,7);
    index=next;
    cache.clear();
    histories.clear();
    if (data) cache.set(data.date,data);
    if (page()==='full' && !newFull) return;
    await render();
  } catch (error) {
    console.warn('暂时无法检查新快照',error);
  } finally {
    checking=false;
  }
}
async function render() {
  const token=++serial;
  const current=page(),monthly=current==='monthly';
  for (const link of document.querySelectorAll('nav a')) {
    if (link.hash==='#'+current) link.setAttribute('aria-current','page');
    else link.removeAttribute('aria-current');
  }
  const full=current==='full';
  const dates=full?(index.fullDays||[]):index.days;
  const latest=dates.at(-1);
  if (full && (fullDate===latest || !dates.includes(fullDate))) fullDate=null;
  const date=full?(fullDate||latest):monthly?index.months[state.month]:current==='about'?latest:state.date;
  const priorDates=monthly?Object.values(index.months):index.days;
  const oldDate=priorDates[priorDates.indexOf(date)-1];
  const [data,prior]=await Promise.all([full?fullDay(date):day(date),full?null:day(oldDate)]);
  if (token!==serial) return;
  snap=data; previous=prior;
  const historical=date!==latest;
  const dateOptions=Object.fromEntries(dates.slice().reverse().map(d=>[d,d]));
  $('#asof').innerHTML=!date?'':`<i class="dot"></i>
    <span>${local?'离线':historical?'复盘':'截至'}</span>
    ${['daily','full','style','markets'].includes(current)&&!local?`<select id="date" aria-label="选择快照日期">${options(dateOptions,date)}</select>`:`<strong>${date}</strong>`}
    ${historical?'<button class="link" id="latest">最新</button>':''}`;
  showFreshness();
  if (full) {
    $('#content').innerHTML=fullPage();
    return;
  }
  if (current==='about'||current==='markets') {
    $('#content').innerHTML=current==='markets'?marketsPage():about();
    return;
  }
  rows=board(snap);
  if (!rows.some(r=>r.id===state.selected)) state.selected=defaultSelection();
  $('#content').innerHTML=controls(monthly)+(current==='style'?stylePage():overview()+table())+`<div class="stamp">采集于 ${china(snap.capturedAt)}（北京时间） · <a href="#about">数据口径</a></div>`;
  if (current==='style') {
    revealTrader();
    updateUrl();
  } else selectRow(state.selected);
}
const redraw=()=>render().catch(showError);
function navigate() {
  $('#profile').close();
  window.scrollTo(0,0);
  redraw();
}
document.addEventListener('change',e=>{
  if (e.target.id==='full-sort') {
    fullSort=e.target.value;
    $('#content').innerHTML=fullPage();
    return;
  }
  if (e.target.id==='date' && page()==='full') {
    fullDate=e.target.value;
    return redraw();
  }
  if (e.target.id==='trader') return chooseTrader(e.target.value);
  if (e.target.id==='strategy') {
    const {id}=e.target.dataset;
    try {
      if (e.target.value==='shared') localStorage.removeItem(tagKey+id);
      else localStorage.setItem(tagKey+id,e.target.value);
    } catch {
      e.target.value=localTag(id);
      $('#tag-status').textContent='浏览器禁止本地存储，未能保存本次选择。';
      return;
    }
    const row=rows.find(r=>r.id===id);
    $('#profile-name').innerHTML=esc(row.name)+badge(id);
    $('#tag-status').textContent=e.target.value==='shared'?'已恢复共享名单。':'已保存在本机，仅影响当前浏览器。';
    redraw();
    return;
  }
  if (!['date','month'].includes(e.target.id)) return;
  state[e.target.id]=e.target.value;
  if (e.target.id!=='date') state.selected=null;
  redraw();
});
document.addEventListener('click',e=>{
  if (e.target.closest('nav a[href="#style"]') && page()!=='style' &&
      !rows?.some(r=>r.id===state.selected && hasOpeningData(r))) state.selected=null;
  const el=e.target.closest('button,[data-open]');
  if (!el) return;
  const d=el.dataset;
  if (el.id==='full-csv') return downloadFull();
  if (d.key==='fullType') {
    fullType=d.value;
    $('#content').innerHTML=fullPage();
    return;
  }
  if (page()==='full' && d.open) return showFullProfile(d.open);
  if (page()==='full' && el.id==='latest') {
    fullDate=null;
    return navigate();
  }
  if (el.id==='market-csv') return downloadMarkets();
  if (d.key==='range') {
    if (el.getAttribute('aria-pressed')!=='true') selectRow(rows[Number(d.value)].id);
    return;
  }
  if (d.key==='venue') {
    venue=d.value;
    $('#content').innerHTML=marketsPage();
    return;
  }
  if (d.trader) return chooseTrader(d.trader);
  if (d.next) return chooseTrader(rows[(rows.findIndex(r=>r.id===state.selected)+Number(d.next)+rows.length)%rows.length].id);
  if (d.review) {
    state.date=snap.date;
    state.selected=d.review;
    location.hash='style';
  } else if (d.key) {
    const prev=state[d.key];
    state[d.key]=d.key==='period'?Number(d.value):d.value;
    if (prev===state[d.key]) return;
    redraw();
  } else if (d.select) selectRow(d.select);
  else if (d.step) selectRow(rows[(rows.findIndex(r=>r.id===state.selected)+Number(d.step)+rows.length)%rows.length].id);
  else if (d.open) showProfile(d.open);
  else if (d.chart) {
    $('#profile').close();
    if (page()==='style') {
      state.selected=d.chart;
      state.period=90;
      location.hash='daily';
      return;
    }
    selectRow(d.chart);
    $('#focus').scrollIntoView({block:'center',behavior:'smooth'});
  } else if (d.snapshot) {
    state.selected=d.id;
    if (page()==='monthly') state.month=d.snapshot.slice(0,7);
    else state.date=d.snapshot;
    navigate();
  } else if (el.id==='download') download();
  else if (el.id==='go-day'||el.id==='latest') {
    state.date=el.id==='latest'?index.latest:snap.date;
    if (el.id==='latest') state.month=index.latest.slice(0,7);
    state.selected=null;
    if (page()==='daily'||page()==='style'||page()==='markets') navigate();
    else location.hash='daily';
  }
});
$('#profile').onclick=e=>{if(e.target===$('#profile') && !e.target.closest('.section-head')) {
  const b=e.target.getBoundingClientRect();
  if (e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom) e.target.close();
}};
async function start() {
  if (local) $('#offline').remove();
  [manualTags,index,reviews]=await Promise.all([readSharedTags(),local?{days:[local.date],latest:local.date,capturedAt:local.capturedAt,fullDays:window.embeddedFull?[window.embeddedFull.date]:[],months:{[local.date.slice(0,7)]:local.date}}:get('index',Math.floor(Date.now()/60_000)),readReviews()]);
  if (!index.days.includes(state.date)) state.date=index.latest;
  if (!Object.hasOwn(index.months,state.month)) state.month=state.date.slice(0,7);
  window.addEventListener('hashchange',navigate);
  await render();
  if (!local) {
    setInterval(checkNewSnapshot,5*60_000);
    document.addEventListener('visibilitychange',checkNewSnapshot);
    $('#profile').addEventListener('close',checkNewSnapshot);
  }
}
start().catch(showError);
