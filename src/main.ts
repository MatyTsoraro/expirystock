import './style.css';
import {
  AppState, Product, Batch, FREE_LIMIT, defaultState, demoState, validateImport,
  parseNumber, parseQty, isValidDateStr, todayStr, addDays, daysUntil, bucket,
  productQty, batchesOf, expiryRows, valueAtRisk, lowStockProducts, canAddProduct,
  adjustQty, setQty, suggestedReorder, countCsv, inventoryCsv, uid,
} from './core';
import { t, Dict } from './i18n';
import { loadState, saveState, saveSafetyCopy, shareText, shareFile, scanNative, isNative, syncNotifications, billingProduct, billingActive, billingPurchase, billingRestore, beepAndVibrate } from './services';

let state: AppState = defaultState();
let view: 'home'|'stock'|'count'|'reorder'|'settings' = 'home';
let searchQ = ''; let stockFilter: 'all'|'low'|'expiring'|'expired'|'d7'|'d30' = 'all';
let expandedId: string|null = null;
let counted: Record<string,number> = (()=>{ try{ return JSON.parse(localStorage.getItem('expirystock.counted')||'{}'); }catch{ return {}; } })();
function persistCounted(){ try{ localStorage.setItem('expirystock.counted',JSON.stringify(counted)); }catch{} }
let undoSnapshot: string|null = null; let toastTimer: ReturnType<typeof setTimeout>|undefined;
let modalHtml = ''; let confirmCb: (()=>void)|null = null;
let webScanner: { stop:()=>Promise<void> }|null = null;
let billingPrice: string|null = null; let billingChecked = false;

const app = document.getElementById('app')!;
const lang = () => state.settings.lang;
const tr = (k:keyof Dict, v:Record<string,string|number>={}) => t(lang(),k,v);
const esc = (s:unknown) => String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
function money(n:number){ try{ return new Intl.NumberFormat(lang()==='he'?'he-IL':'en-US',{style:'currency',currency:state.settings.currency,maximumFractionDigits:2}).format(n); }catch{ return n.toFixed(2)+' '+state.settings.currency; } }
function fmtDate(ds:string){ const [y,m,d]=ds.split('-').map(Number) as [number,number,number]; try{ return new Intl.DateTimeFormat(lang()==='he'?'he-IL':'en-GB',{day:'numeric',month:'short',year:'numeric'}).format(new Date(y,m-1,d)); }catch{ return ds; } }
function daysLabel(days:number){ if(days<0) return tr('expiredDays',{n:-days}); if(days===0) return tr('today'); if(days===1) return tr('tomorrow'); return tr('daysLeft',{n:days}); }

function persist(){ saveState(state); scheduleNotifs(); }
let notifTimer:ReturnType<typeof setTimeout>|undefined;
function scheduleNotifs(){ clearTimeout(notifTimer); notifTimer=setTimeout(()=>{ void syncNotifications(state,(name,lead)=>`${name} — ${lead===0?tr('today'):tr('daysLeft',{n:lead})}`); },800); }
function snapshot(){ undoSnapshot = JSON.stringify(state); }
function toast(msg:string, withUndo=false){
  const el=document.getElementById('toast')!; el.innerHTML=`<span>${esc(msg)}</span>${withUndo?`<button data-action="undo">${esc(tr('undo'))}</button>`:''}`;
  el.classList.add('show'); clearTimeout(toastTimer); toastTimer=setTimeout(()=>el.classList.remove('show'), withUndo?6000:3000);
}
function mutate(fn:()=>void, msg?:string, undo=false){ if(undo) snapshot(); fn(); persist(); render(); if(msg) toast(msg,undo); }

function render(){
  document.documentElement.lang = lang(); document.documentElement.dir = lang()==='he'?'rtl':'ltr';
  const showOnboarding = !state.settings.onboarded && state.products.length===0;
  app.innerHTML = `
    <header class="topbar"><div class="brand"><span class="logo" aria-hidden="true">📦</span><div><strong>ExpiryStock</strong><small>${esc(state.settings.shopName||tr('tagline'))}</small></div></div>
    <button class="iconbtn" data-action="toggle-lang" aria-label="${esc(tr('language'))}">${lang()==='he'?'EN':'עב'}</button></header>
    <main id="main">${showOnboarding?onboardingHtml():viewHtml()}</main>
    ${showOnboarding?'':navHtml()}
    <div id="modal-root">${modalHtml}</div>
    <div id="toast" role="status" aria-live="polite"></div>`;
  const first=document.querySelector<HTMLElement>('[data-autofocus]'); if(first) first.focus();
}
function navHtml(){
  const items:[typeof view,string,string][]=[['home','🏠',tr('home')],['stock','📦',tr('stock')],['count','🧮',tr('count')],['reorder','🛒',tr('reorder')],['settings','⚙️',tr('settings')]];
  return `<nav class="bottomnav" aria-label="Main">${items.map(([v,icon,label])=>`<button data-action="nav" data-view="${v}" class="${view===v?'active':''}" aria-current="${view===v}"><span aria-hidden="true">${icon}</span>${esc(label)}</button>`).join('')}</nav>`;
}
function onboardingHtml(){
  return `<section class="hero"><h1>${esc(tr('emptyTitle'))}</h1><p>${esc(tr('emptyBody'))}</p>
    <div class="steps">
      <div class="step"><span>📷</span><strong>${esc(tr('welcome1'))}</strong><small>${esc(tr('welcome1b'))}</small></div>
      <div class="step"><span>📅</span><strong>${esc(tr('welcome2'))}</strong><small>${esc(tr('welcome2b'))}</small></div>
      <div class="step"><span>🔔</span><strong>${esc(tr('welcome3'))}</strong><small>${esc(tr('welcome3b'))}</small></div>
    </div>
    <button class="btn primary big" data-action="scan">📷 ${esc(tr('scan'))}</button>
    <button class="btn big" data-action="add-product">${esc(tr('startFirst'))}</button>
    <button class="btn ghost big" data-action="demo">${esc(tr('tryDemo'))}</button>
    <button class="linkbtn" data-action="start-empty">${esc(tr('startEmpty'))}</button>
    <p class="privacy">🔒 ${esc(tr('privacy'))}</p></section>`;
}
function viewHtml(){ return view==='home'?homeHtml():view==='stock'?stockHtml():view==='count'?countHtml():view==='reorder'?reorderHtml():settingsHtml(); }

function homeHtml(){
  const rows=expiryRows(state).filter(r=>r.days<=30 && state.settings.snoozed[r.batch.id]!==todayStr());
  const expired=rows.filter(r=>r.days<0).length, d7=rows.filter(r=>r.days>=0&&r.days<=7).length, d30=rows.filter(r=>r.days>7&&r.days<=30).length;
  const low=lowStockProducts(state).length;
  return `<section>
    <div class="risk card"><small>${esc(tr('valueAtRisk'))}</small><strong>${esc(money(valueAtRisk(state,30)))}</strong>
    <div class="chips">
      <button class="chip danger" data-action="goto-filter" data-f="expired">${esc(tr('expired'))}: ${expired}</button>
      <button class="chip warn" data-action="goto-filter" data-f="d7">${esc(tr('exp7'))}: ${d7}</button>
      <button class="chip" data-action="goto-filter" data-f="d30">${esc(tr('exp30'))}: ${d30}</button>
      <button class="chip" data-action="nav" data-view="reorder">${esc(tr('lowStock'))}: ${low}</button>
    </div></div>
    <div class="quickrow">
      <button class="btn primary big" data-action="scan">📷 ${esc(tr('scan'))}</button>
      <button class="btn big" data-action="add-product">＋ ${esc(tr('addProduct'))}</button>
    </div>
    <h2>${esc(tr('expiringFirst'))}</h2>
    ${rows.length?rows.slice(0,12).map(r=>expiryCard(r.product,r.batch,r.days,r.value)).join(''):`<div class="empty card"><span>✅</span><p>${esc(tr('nothingExpiring'))}</p><button class="btn" data-action="scan">📷 ${esc(tr('scan'))}</button></div>`}
  </section>`;
}
function expiryCard(p:Product,b:Batch,days:number,value:number){
  const cls=days<0?'danger':days<=7?'warn':'';
  return `<article class="card expiry ${cls}">
    <div class="row between"><strong>${esc(p.name)}</strong><span class="badge ${cls}">${esc(daysLabel(days))}</span></div>
    <div class="muted">${esc(tr('qty'))}: ${b.qty} · ${esc(money(value))} · ${esc(tr('expiresOn',{d:fmtDate(b.expiry!)}))}${p.location?` · ${esc(p.location)}`:''}</div>
    <div class="actions">
      ${days<0?`<button class="btn small primary" data-action="delete-batch" data-bid="${b.id}">🗑️ ${esc(tr('discard'))}</button>`:`<button class="btn small primary" data-action="sold-one" data-pid="${p.id}">✓ ${esc(tr('soldOne'))}</button>`}
      <button class="btn small" data-action="remind" data-bid="${b.id}">⏰ ${esc(tr('remindTomorrow'))}</button>
      <button class="btn small ghost" data-action="open-product" data-pid="${p.id}">${esc(tr('edit'))}</button>
    </div></article>`;
}
function filteredProducts(){
  const q=searchQ.trim().toLowerCase();
  return state.products.filter(p=>{
    if(stockFilter==='low'&&productQty(state,p.id)>p.lowStock) return false;
    if(stockFilter==='expiring'&&!batchesOf(state,p.id).some(b=>b.expiry&&b.qty>0&&daysUntil(b.expiry)<=30)) return false;
    if(stockFilter==='expired'&&!batchesOf(state,p.id).some(b=>b.expiry&&b.qty>0&&daysUntil(b.expiry)<0)) return false;
    if(stockFilter==='d7'&&!batchesOf(state,p.id).some(b=>b.expiry&&b.qty>0&&daysUntil(b.expiry)>=0&&daysUntil(b.expiry)<=7)) return false;
    if(stockFilter==='d30'&&!batchesOf(state,p.id).some(b=>b.expiry&&b.qty>0&&daysUntil(b.expiry)>7&&daysUntil(b.expiry)<=30)) return false;
    if(!q) return true;
    return [p.name,p.barcode,p.category,p.location].join(' ').toLowerCase().includes(q);
  }).sort((a,b)=>a.name.localeCompare(b.name));
}
function stockHtml(){
  return `<section>
    <div class="quickrow"><button class="btn primary big" data-action="scan">📷 ${esc(tr('scan'))}</button>
    <button class="btn big" data-action="add-product">＋ ${esc(tr('addProduct'))}</button></div>
    <label class="search"><span aria-hidden="true">🔍</span><input id="search" type="search" inputmode="search" placeholder="${esc(tr('search'))}" value="${esc(searchQ)}" aria-label="${esc(tr('search'))}"></label>
    <div class="chips" role="tablist">
      ${(['all','low','expiring'] as const).map(f=>`<button class="chip ${stockFilter===f?'active':''}" data-action="filter" data-f="${f}">${esc(tr(f==='all'?'all':f==='low'?'low':'expiring'))}</button>`).join('')}${(['expired','d7','d30'].includes(stockFilter))?`<button class="chip active" data-action="filter" data-f="${stockFilter}">${esc(tr(stockFilter==='expired'?'expired':stockFilter==='d7'?'exp7':'exp30'))}</button>`:''}
      <span class="muted count-label">${state.settings.pro?esc(tr('proFeature')):esc(tr('ofProducts',{a:state.products.length,b:FREE_LIMIT}))}</span>
    </div>
    <div id="stock-list">${stockListHtml()}</div>
  </section>`;
}
function stockListHtml(){
  const list=filteredProducts();
  if(!state.products.length) return `<div class="empty card"><span>📦</span><p>${esc(tr('emptyBody'))}</p><button class="btn primary" data-action="scan">📷 ${esc(tr('scan'))}</button></div>`;
  if(!list.length) return `<div class="empty card"><span>🔍</span><p>${esc(tr('noResults'))}</p><button class="btn" data-action="clear-search">${esc(tr('clearSearch'))}</button></div>`;
  return list.map(p=>productCard(p)).join('');
}
function productCard(p:Product){
  const q=productQty(state,p.id); const bs=batchesOf(state,p.id);
  const nearest=bs.find(b=>b.expiry&&b.qty>0); const nd=nearest?daysUntil(nearest.expiry!):null;
  const low=q<=p.lowStock;
  const expanded=expandedId===p.id;
  return `<article class="card product">
    <div class="row between">
      <button class="product-main" data-action="toggle-expand" data-pid="${p.id}" aria-expanded="${expanded}">
        <strong>${esc(p.name)}</strong>
        <small class="muted">${[p.category,p.location,p.barcode].filter(Boolean).map(esc).join(' · ')}</small>
        ${nearest?`<span class="badge ${nd!<0?'danger':nd!<=7?'warn':''}">${esc(daysLabel(nd!))}</span>`:''}
        ${low?`<span class="badge warn">${esc(tr('lowStock'))}</span>`:''}
      </button>
      <div class="qtybox" aria-label="${esc(tr('qty'))}">
        <button class="qtybtn" data-action="qty-minus" data-pid="${p.id}" aria-label="−1" ${q<=0?'disabled':''}>−</button>
        <strong>${q}</strong>
        <button class="qtybtn" data-action="qty-plus" data-pid="${p.id}" aria-label="+1">＋</button>
      </div>
    </div>
    ${expanded?`<div class="batches"><h3>${esc(tr('batchesTitle'))}</h3>
      ${bs.length?bs.map(b=>`<div class="batch row between"><span>${b.qty} × ${esc(money(p.cost))}${b.expiry?` · <b class="${bucket(b.expiry)==='expired'?'red':bucket(b.expiry)==='d7'?'amber':''}">${esc(fmtDate(b.expiry))} (${esc(daysLabel(daysUntil(b.expiry)))})</b>`:` · ${esc(tr('noExpiry'))}`}</span>
        <span class="batch-actions"><button class="iconbtn" data-action="edit-batch" data-bid="${b.id}" aria-label="${esc(tr('editBatch'))}">✏️</button>
        <button class="iconbtn" data-action="delete-batch" data-bid="${b.id}" aria-label="${esc(tr('removeBatch'))}">🗑️</button></span></div>`).join(''):`<p class="muted">—</p>`}
      <div class="actions">
        <button class="btn small primary" data-action="add-batch" data-pid="${p.id}">＋ ${esc(tr('addBatch'))}</button>
        <button class="btn small" data-action="edit-product" data-pid="${p.id}">✏️ ${esc(tr('edit'))}</button>
        <button class="btn small danger-outline" data-action="delete-product" data-pid="${p.id}">🗑️ ${esc(tr('delete'))}</button>
      </div></div>`:''}
  </article>`;
}
function countHtml(){
  if(!state.products.length) return `<section><h2>${esc(tr('countTitle'))}</h2><div class="empty card"><span>🧮</span><p>${esc(tr('emptyBody'))}</p><button class="btn primary" data-action="add-product">${esc(tr('addProduct'))}</button></div></section>`;
  const changed=state.products.filter(p=>(counted[p.id]??productQty(state,p.id))!==productQty(state,p.id)).length;
  return `<section><h2>${esc(tr('countTitle'))}</h2><p class="muted">${esc(tr('countBody'))}</p>
    <button class="btn primary big" data-action="scan-count">📷 ${esc(tr('scan'))} (+1)</button>
    <div class="count-head row"><span>${esc(tr('name'))}</span><span>${esc(tr('system'))}</span><span>${esc(tr('counted'))}</span><span>${esc(tr('variance'))}</span></div>
    ${state.products.map(p=>{const sys=productQty(state,p.id);const c=counted[p.id]??sys;const v=Math.round((c-sys)*1000)/1000;return `<div class="card count-row">
      <strong>${esc(p.name)}</strong><span>${sys}</span>
      <span class="qtybox small"><button class="qtybtn" data-action="count-minus" data-pid="${p.id}" aria-label="−1">−</button>
      <input class="count-input" data-count-pid="${p.id}" inputmode="decimal" value="${c}" aria-label="${esc(tr('counted'))} ${esc(p.name)}">
      <button class="qtybtn" data-action="count-plus" data-pid="${p.id}" aria-label="+1">＋</button></span>
      <span class="${v===0?'muted':v<0?'red':'green'}">${v>0?'+':''}${v}</span></div>`;}).join('')}
    <div class="quickrow"><button class="btn primary big" data-action="apply-count" ${changed?'':'disabled'}>${esc(tr('applyCount'))}${changed?` (${changed})`:''}</button>
    <button class="btn big" data-action="export-count">⬇ ${esc(tr('exportCsv'))}</button></div>
  </section>`;
}
function reorderList(){ return lowStockProducts(state).map(p=>({p,qty:productQty(state,p.id),suggested:suggestedReorder(state,p)})); }
function reorderText(){
  const lines=[tr('shareOrderIntro'),''];
  for(const r of reorderList()) lines.push(`• ${r.p.name} — ${tr('suggested',{n:r.suggested})}${r.p.barcode?` (${r.p.barcode})`:''}`);
  lines.push('',tr('thanks')); if(state.settings.shopName) lines.push(state.settings.shopName);
  return lines.join('\n');
}
function reorderHtml(){
  const list=reorderList();
  return `<section><h2>${esc(tr('reorderTitle'))}</h2><p class="muted">${esc(tr('reorderBody'))}</p>
  ${list.length?list.map(r=>`<article class="card row between"><div><strong>${esc(r.p.name)}</strong><div class="muted">${esc(tr('qty'))}: ${r.qty} · ${esc(tr('threshold'))} ${r.p.lowStock}${r.p.supplier?` · ${esc(r.p.supplier)}`:''}</div></div><span class="badge warn">${esc(tr('suggested',{n:r.suggested}))}</span></article>`).join('')
  +`<button class="btn whatsapp big" data-action="share-whatsapp">💬 ${esc(tr('shareWhatsApp'))}</button>
    <div class="quickrow"><button class="btn big" data-action="share-reorder">${esc(tr('share'))}</button><button class="btn big" data-action="copy-reorder">${esc(tr('copy'))}</button></div>`
  :`<div class="empty card"><span>✅</span><p>${esc(tr('nothingToReorder'))}</p></div>`}
  </section>`;
}
function settingsHtml(){
  const totalValue=state.products.reduce((a,p)=>a+productQty(state,p.id)*p.cost,0);
  const currencies=['USD','EUR','GBP','ILS','AED','SAR','INR','BRL','MXN','ZAR','NGN','KES','PHP','IDR','PLN','TRY'];
  return `<section><h2>${esc(tr('settingsTitle'))}</h2>
    <div class="card stats"><span>${state.products.length} ${esc(tr('products'))}</span><span>${state.batches.length} ${esc(tr('batches'))}</span><span>${esc(tr('totalValue'))}: <b>${esc(money(totalValue))}</b></span></div>
    <div class="card form">
      <label>${esc(tr('shopName'))}<input id="set-shop" maxlength="80" value="${esc(state.settings.shopName)}" autocomplete="organization"></label>
      <label>${esc(tr('language'))}<select id="set-lang"><option value="en" ${lang()==='en'?'selected':''}>English</option><option value="he" ${lang()==='he'?'selected':''}>עברית</option></select></label>
      <label>${esc(tr('currency'))}<select id="set-currency">${currencies.map(c=>`<option ${state.settings.currency===c?'selected':''}>${c}</option>`).join('')}</select></label>
      <label class="switch-row"><span><b>${esc(tr('notifications'))}</b><small class="muted">${esc(tr('notificationsBody'))}</small></span>
      <input type="checkbox" id="set-notif" ${state.settings.notifications?'checked':''}></label>
      <button class="btn primary" data-action="save-settings">${esc(tr('save'))}</button>
    </div>
    <div class="card pro-card"><h3>⭐ ${esc(tr('proTitle'))}</h3><p>${esc(tr('proBody'))}</p>
      <p><b>${esc(billingPrice||tr('proPrice'))}</b> <small class="muted">${esc(tr('proNote'))}</small></p>
      ${state.settings.pro?`<p class="green">✓ ${esc(tr('proActive'))}</p>`:`<div class="quickrow"><button class="btn primary" data-action="subscribe">${esc(tr('subscribe'))}</button><button class="btn" data-action="restore">${esc(tr('restore'))}</button></div>`}
    </div>
    <div class="card form"><h3>${esc(tr('backup'))}</h3>
      <button class="btn" data-action="export-backup">⬇ ${esc(tr('exportBackup'))}</button>
      <label class="btn filebtn">⬆ ${esc(tr('importBackup'))}<input type="file" id="import-file" accept="application/json,.json" hidden></label>
      <button class="btn" data-action="export-inventory">⬇ ${esc(tr('inventoryReport'))} CSV</button>
      <button class="btn ghost" data-action="demo">${esc(tr('demoData'))}</button>
      <p class="privacy">🔒 ${esc(tr('privacy'))}</p>
    </div>
    <div class="card danger-zone"><h3>${esc(tr('danger'))}</h3><button class="btn danger-outline" data-action="delete-all">${esc(tr('deleteAll'))}</button></div>
    <p class="muted center">ExpiryStock · ${esc(tr('version'))} 1.0.0</p>
  </section>`;
}

/* ---------- Modals ---------- */
function openModal(html:string){ modalHtml=`<div class="modal-backdrop" data-action="backdrop"><div class="modal" role="dialog" aria-modal="true">${html}</div></div>`; render(); }
function closeModal(){ modalHtml=''; confirmCb=null; if(webScanner){ void webScanner.stop().catch(()=>{}); webScanner=null; } render(); }
function confirmModal(message:string,cb:()=>void,confirmLabel?:string){
  confirmCb=cb;
  openModal(`<p class="confirm-text">${esc(message)}</p><div class="quickrow">
    <button class="btn" data-action="close-modal">${esc(tr('cancel'))}</button>
    <button class="btn primary" data-action="confirm-yes">${esc(confirmLabel||tr('save'))}</button></div>`);
}
function expiryChipsHtml(selected:string|null){
  const t=todayStr();
  return `<div class="chips" id="expiry-chips">
    ${[7,30,90,180].map(n=>`<button type="button" class="chip ${selected===addDays(t,n)?'active':''}" data-chip-days="${n}">${esc(tr('inDays',{n}))}</button>`).join('')}
    <button type="button" class="chip ${selected===null?'active':''}" data-chip-days="none">${esc(tr('noExpiry'))}</button></div>`;
}
function productModal(p?:Product, presetBarcode=''){
  const isNew=!p;
  openModal(`<h2>${esc(isNew?tr('newProduct'):tr('editProduct'))}</h2>
  ${isNew?`<p class="muted">${esc(tr('firstProductHint'))}</p>`:''}
  <form id="product-form" class="form" data-pid="${p?.id??''}">
    <label>${esc(tr('name'))} *<input name="name" maxlength="120" value="${esc(p?.name??'')}" data-autofocus autocomplete="off" placeholder="${lang()==='he'?'שק מזון לכלב':'Dog food bag'}"></label>
    <div class="error" id="form-error" role="alert"></div>
    <label>${esc(tr('barcode'))}<input name="barcode" maxlength="64" value="${esc(p?.barcode??presetBarcode)}" inputmode="numeric" autocomplete="off"></label>
    <div class="grid2">
      <label>${esc(tr('category'))}<input name="category" maxlength="60" value="${esc(p?.category??'')}" list="cats"></label>
      <label>${esc(tr('location'))}<input name="location" maxlength="60" value="${esc(p?.location??'')}" list="locs"></label>
    </div>
    <datalist id="cats">${[...new Set(state.products.map(x=>x.category).filter(Boolean))].map(c=>`<option value="${esc(c)}">`).join('')}</datalist>
    <datalist id="locs">${[...new Set(state.products.map(x=>x.location).filter(Boolean))].map(c=>`<option value="${esc(c)}">`).join('')}</datalist>
    <div class="grid2">
      <label>${esc(tr('cost'))} (${esc(state.settings.currency)})<input name="cost" inputmode="decimal" value="${p?p.cost:''}" placeholder="0.00"></label>
      <label>${esc(tr('threshold'))}<input name="lowStock" inputmode="decimal" value="${p?p.lowStock:3}"></label>
    </div>
    ${isNew?`<div class="grid2"><label>${esc(tr('initialQty'))}<input name="qty" inputmode="decimal" value="1"></label>
      <label>${esc(tr('expiry'))}<input name="expiry" type="date"></label></div>
      ${expiryChipsHtml(null)}<small class="muted">${esc(tr('helpExpiry'))}</small>`:''}
    <label>${esc(tr('supplier'))}<input name="supplier" maxlength="80" value="${esc(p?.supplier??'')}"></label>
    <div class="quickrow"><button type="button" class="btn" data-action="close-modal">${esc(tr('cancel'))}</button>
    <button type="submit" class="btn primary big">${esc(tr('save'))}</button></div>
  </form>`);
  wireExpiryChips();
}
function batchModal(pid:string,b?:Batch){
  const p=state.products.find(x=>x.id===pid)!;
  openModal(`<h2>${esc(b?tr('editBatch'):tr('addBatch'))}</h2><p class="muted"><b>${esc(p.name)}</b> · ${esc(tr('addBatchFast'))}</p>
  <form id="batch-form" class="form" data-pid="${pid}" data-bid="${b?.id??''}">
    <label>${esc(tr('batchQty'))}<input name="qty" inputmode="decimal" value="${b?b.qty:1}" data-autofocus></label>
    <div class="error" id="form-error" role="alert"></div>
    <label>${esc(tr('expiry'))}<input name="expiry" type="date" value="${b?.expiry??''}"></label>
    ${expiryChipsHtml(b?b.expiry:null)}
    <small class="muted">${esc(tr('helpExpiry'))}</small>
    <label>${esc(tr('note'))}<input name="note" maxlength="120" value="${esc(b?.note??'')}"></label>
    <div class="quickrow"><button type="button" class="btn" data-action="close-modal">${esc(tr('cancel'))}</button>
    <button type="submit" class="btn primary big">${esc(tr('save'))}</button></div>
  </form>`);
  wireExpiryChips();
}
function wireExpiryChips(){
  document.querySelectorAll<HTMLButtonElement>('[data-chip-days]').forEach(btn=>{
    btn.onclick=()=>{
      const input=document.querySelector<HTMLInputElement>('input[name="expiry"]')!;
      input.value=btn.dataset.chipDays==='none'?'':addDays(todayStr(),Number(btn.dataset.chipDays));
      document.querySelectorAll('[data-chip-days]').forEach(x=>x.classList.toggle('active',x===btn));
    };
  });
}
function paywallModal(){
  openModal(`<div class="paywall"><span class="big-emoji">⭐</span><h2>${esc(tr('freeLimitTitle'))}</h2>
  <p>${esc(tr('freeLimitBody',{n:FREE_LIMIT}))}</p><p><b>${esc(billingPrice||tr('proPrice'))}</b></p>
  <p class="muted">${esc(tr('proNote'))}</p>
  <button class="btn primary big" data-action="subscribe">${esc(tr('goPro'))}</button>
  <button class="btn big" data-action="restore">${esc(tr('restore'))}</button>
  <button class="linkbtn" data-action="close-modal">${esc(tr('close'))}</button></div>`);
  void refreshBillingPrice();
}
async function refreshBillingPrice(){
  if(billingChecked) return; billingChecked=true;
  const r=await billingProduct(); if(r.available&&r.priceString){ billingPrice=r.priceString; render(); }
}
function scannerModal(){
  openModal(`<h2>📷 ${esc(tr('scan'))}</h2><div id="reader" class="reader"></div>
  <p class="muted" id="scan-status"></p>
  <form id="manual-scan" class="form"><label>${esc(tr('manualBarcode'))}<input name="code" inputmode="numeric" autocomplete="off"></label>
  <div class="quickrow"><button type="button" class="btn" data-action="close-modal">${esc(tr('cancel'))}</button>
  <button class="btn primary" type="submit">${esc(tr('find'))}</button></div></form>`);
  void startWebScanner();
}
async function startWebScanner(){
  try{
    const { Html5Qrcode } = await import('html5-qrcode');
    const scanner=new Html5Qrcode('reader');
    webScanner={stop:async()=>{ try{ await scanner.stop(); }catch{} try{ scanner.clear(); }catch{} }};
    await scanner.start({facingMode:'environment'},{fps:10,qrbox:{width:260,height:160}},
      (decoded:string)=>{ beepAndVibrate(); void webScanner?.stop(); webScanner=null; handleBarcode(decoded.trim()); },
      ()=>{});
  }catch{
    const el=document.getElementById('scan-status'); if(el) el.textContent=tr('cameraDenied');
  }
}
let scanPurpose:'stock'|'count'='stock';
async function doScan(purpose:'stock'|'count'){
  scanPurpose=purpose;
  if(isNative()){
    try{ const code=await scanNative(); if(code) handleBarcode(code.trim()); }
    catch{ toast(tr('cameraDenied')); scannerModal(); }
  } else scannerModal();
}
function handleBarcode(code:string){
  if(!code) return;
  const p=state.products.find(x=>x.barcode&&x.barcode===code);
  if(scanPurpose==='count'){
    if(p){ counted[p.id]=(counted[p.id]??productQty(state,p.id))+1; persistCounted(); view='count'; modalHtml=''; render(); toast(`${tr('scanFound',{name:p.name})} +1`); }
    else { toast(tr('scanUnknown',{code})); }
    return;
  }
  modalHtml='';
  if(p){ toast(tr('scanFound',{name:p.name})); batchModal(p.id); }
  else {
    if(!canAddProduct(state)){ paywallModal(); return; }
    productModal(undefined,code);
    const err=document.getElementById('form-error'); if(err) err.textContent=tr('scanUnknown',{code});
  }
}

/* ---------- Events ---------- */
app.addEventListener('click',e=>{
  const el=(e.target as HTMLElement).closest<HTMLElement>('[data-action]'); if(!el) return;
  const a=el.dataset.action!;
  const pid=el.dataset.pid||''; const bid=el.dataset.bid||'';
  switch(a){
    case 'nav': view=el.dataset.view as typeof view; render(); window.scrollTo(0,0); break;
    case 'toggle-lang': mutate(()=>{ state.settings.lang=lang()==='he'?'en':'he'; }); break;
    case 'goto-expiring': view='stock'; stockFilter='expiring'; render(); break;
    case 'goto-filter': view='stock'; stockFilter=el.dataset.f as typeof stockFilter; render(); break;
    case 'filter': stockFilter=el.dataset.f as typeof stockFilter; render(); break;
    case 'clear-search': searchQ=''; render(); break;
    case 'scan': void doScan('stock'); break;
    case 'scan-count': void doScan('count'); break;
    case 'add-product': if(!canAddProduct(state)) paywallModal(); else productModal(); break;
    case 'edit-product': productModal(state.products.find(p=>p.id===pid)); break;
    case 'open-product': view='stock'; expandedId=pid; render(); break;
    case 'toggle-expand': expandedId=expandedId===pid?null:pid; render(); break;
    case 'add-batch': batchModal(pid); break;
    case 'edit-batch': { const b=state.batches.find(x=>x.id===bid); if(b) batchModal(b.productId,b); break; }
    case 'delete-batch': mutate(()=>{ state.batches=state.batches.filter(x=>x.id!==bid); },tr('deleted'),true); break;
    case 'delete-product': { const p=state.products.find(x=>x.id===pid); if(p) confirmModal(tr('deleteProductConfirm',{name:p.name}),()=>{
        mutate(()=>{ state.products=state.products.filter(x=>x.id!==pid); state.batches=state.batches.filter(x=>x.productId!==pid); },tr('deleted'),true); },tr('delete')); break; }
    case 'qty-plus': mutate(()=>{ state.batches=adjustQty(state,pid,1); },tr('qtyUpdated'),true); break;
    case 'qty-minus': mutate(()=>{ state.batches=adjustQty(state,pid,-1); },tr('qtyUpdated'),true); break;
    case 'sold-one': mutate(()=>{ state.batches=adjustQty(state,pid,-1); },tr('soldOne')+' ✓',true); break;
    case 'remind': mutate(()=>{ state.settings.snoozed[bid]=todayStr(); },tr('remindTomorrow')+' ⏰'); break;
    case 'count-plus': counted[pid]=(counted[pid]??productQty(state,pid))+1; persistCounted(); render(); break;
    case 'count-minus': counted[pid]=Math.max(0,(counted[pid]??productQty(state,pid))-1); persistCounted(); render(); break;
    case 'apply-count': {
      const changed=state.products.filter(p=>(counted[p.id]??productQty(state,p.id))!==productQty(state,p.id));
      const big=changed.filter(p=>Math.abs((counted[p.id]??0)-productQty(state,p.id))>=10).map(p=>`${p.name}: ${productQty(state,p.id)} → ${counted[p.id]}`).join('\n');
      confirmModal(tr('countConfirm',{n:changed.length})+(big?'\n\n'+big:''),()=>{
        mutate(()=>{ for(const p of changed) state.batches=setQty(state,p.id,counted[p.id]!); counted={}; persistCounted(); },tr('countApplied'),true);
      },tr('applyCount')); break; }
    case 'export-count': void shareFile(`expirystock-count-${todayStr()}.csv`,'\ufeff'+countCsv(state,counted),'text/csv'); break;
    case 'export-inventory': void shareFile(`expirystock-inventory-${todayStr()}.csv`,'\ufeff'+inventoryCsv(state),'text/csv'); break;
    case 'share-whatsapp': window.open(`https://wa.me/?text=${encodeURIComponent(reorderText())}`,'_blank'); break;
    case 'share-reorder': void shareText(tr('orderFor'),reorderText()); break;
    case 'copy-reorder': void navigator.clipboard?.writeText(reorderText()).then(()=>toast(tr('copied'))); break;
    case 'demo': confirmModal(tr('demoConfirm'),()=>{ mutate(()=>{ const prev=state.settings; state=demoState(prev.lang,prev.currency); state.settings={...state.settings,shopName:prev.shopName,notifications:prev.notifications,pro:prev.pro,proCheckedAt:prev.proCheckedAt}; counted={}; view='home'; },tr('saved'),true); }); break;
    case 'start-empty': mutate(()=>{ state.settings.onboarded=true; }); break;
    case 'save-settings': {
      const shop=(document.getElementById('set-shop') as HTMLInputElement).value.trim();
      const lg=(document.getElementById('set-lang') as HTMLSelectElement).value as 'en'|'he';
      const cur=(document.getElementById('set-currency') as HTMLSelectElement).value;
      const notif=(document.getElementById('set-notif') as HTMLInputElement).checked;
      mutate(()=>{ state.settings.shopName=shop; state.settings.lang=lg; state.settings.currency=cur; state.settings.notifications=notif; },tr('saved'));
      if(notif) void syncNotifications(state,(name,lead)=>`${name} — ${lead===0?tr('today'):tr('daysLeft',{n:lead})}`,true).then(ok=>toast(ok?tr('expiryAlertsOn'):tr('notifDenied')));
      break; }
    case 'export-backup': {
      const payload=JSON.stringify({app:'expirystock',exportedAt:new Date().toISOString(),state},null,2);
      void shareFile(`expirystock-backup-${todayStr()}.json`,payload,'application/json').then(()=>toast(tr('backupDone'))); break; }
    case 'delete-all': confirmModal(tr('deleteAllConfirm'),()=>{ void saveSafetyCopy(state); mutate(()=>{ const s=state.settings; state=defaultState(); state.settings={...s,onboarded:true,pro:s.pro}; counted={}; view='home'; },tr('deleted')); },tr('delete')); break;
    case 'subscribe': void (async()=>{
        const r=await billingPurchase();
        if(r.active){ modalHtml=''; mutate(()=>{ state.settings.pro=true; state.settings.proCheckedAt=new Date().toISOString(); },tr('proActive')); }
        else toast(r.available?tr('purchaseFailed'):tr('billingUnavailable'));
      })(); break;
    case 'restore': void (async()=>{
        const active=await billingRestore();
        if(active){ modalHtml=''; mutate(()=>{ state.settings.pro=true; state.settings.proCheckedAt=new Date().toISOString(); },tr('proActive')); }
        else toast(tr('billingUnavailable'));
      })(); break;
    case 'undo': if(undoSnapshot){ try{ const restored=validateImport(JSON.parse(undoSnapshot)); const raw=JSON.parse(undoSnapshot); restored.settings.pro=raw.settings?.pro===true||state.settings.pro; restored.settings.onboarded=true; restored.settings.snoozed=raw.settings?.snoozed??{}; state=restored; undoSnapshot=null; persist(); render(); toast(tr('saved')); }catch{} } break;
    case 'confirm-yes': { const cb=confirmCb; modalHtml=''; confirmCb=null; if(cb) cb(); else render(); break; }
    case 'close-modal': closeModal(); break;
    case 'backdrop': if(e.target===el) closeModal(); break;
  }
});
app.addEventListener('input',e=>{
  const el=e.target as HTMLInputElement;
  if(el.id==='search'){ searchQ=el.value; const list=document.getElementById('stock-list'); if(list) list.innerHTML=stockListHtml(); }
  if(el.dataset.countPid){ const v=parseQty(el.value); if(v!==null){ counted[el.dataset.countPid]=v; persistCounted();
      const row=el.closest('.count-row'); const p=state.products.find(x=>x.id===el.dataset.countPid);
      if(row&&p){ const sys=productQty(state,p.id); const diff=Math.round((v-sys)*1000)/1000; const cell=row.lastElementChild as HTMLElement; cell.textContent=(diff>0?'+':'')+diff; cell.className=diff===0?'muted':diff<0?'red':'green'; }
      const changedN=state.products.filter(x=>(counted[x.id]??productQty(state,x.id))!==productQty(state,x.id)).length;
      const applyBtn=document.querySelector<HTMLButtonElement>('[data-action="apply-count"]'); if(applyBtn){ applyBtn.disabled=changedN===0; applyBtn.textContent=tr('applyCount')+(changedN?` (${changedN})`:''); }
    } }
});
app.addEventListener('focusin',e=>{ const el=e.target as HTMLInputElement; if(el.dataset?.countPid) el.select(); });
app.addEventListener('change',e=>{
  const el=e.target as HTMLInputElement;
  if(el.id==='import-file'&&el.files?.[0]){
    const file=el.files[0];
    void file.text().then(text=>{
      let imported:AppState;
      try{ imported=validateImport(JSON.parse(text)); }
      catch{ toast(tr('importBad')); return; }
      if(!state.settings.pro&&imported.products.length>FREE_LIMIT){ toast(tr('importTooMany',{n:imported.products.length,limit:FREE_LIMIT})); paywallModal(); return; }
      confirmModal(tr('importConfirm'),()=>{
        void saveSafetyCopy(state);
        mutate(()=>{ const pro=state.settings.pro; state=imported; state.settings.pro=pro; counted={}; view='home'; },tr('importDone'),true);
      },tr('importBackup'));
    }).catch(()=>toast(tr('importBad')));
  }
  if(el.dataset.countPid) render();
});
app.addEventListener('submit',e=>{
  e.preventDefault();
  const form=e.target as HTMLFormElement;
  const fd=new FormData(form);
  const err=document.getElementById('form-error');
  const fail=(msg:string)=>{ if(err) err.textContent=msg; };
  if(form.id==='manual-scan'){ const code=String(fd.get('code')||'').trim(); if(code){ if(webScanner){void webScanner.stop();webScanner=null;} handleBarcode(code); } return; }
  if(form.id==='product-form'){
    const pid=form.dataset.pid||'';
    const name=String(fd.get('name')||'').trim();
    if(!name) return fail(tr('nameRequired'));
    const barcode=String(fd.get('barcode')||'').trim();
    const dup=barcode?state.products.find(p=>p.barcode===barcode&&p.id!==pid):undefined;
    if(dup){ fail(tr('duplicateBarcode',{name:dup.name})); const b=document.createElement('button'); b.type='button'; b.className='btn small primary'; b.textContent=tr('openExisting'); b.onclick=()=>{ modalHtml=''; view='stock'; expandedId=dup.id; render(); }; err?.appendChild(document.createElement('br')); err?.appendChild(b); return; }
    const cost=parseNumber(String(fd.get('cost')||'0')||'0',{allowZero:true}); if(cost===null) return fail(tr('badNumber'));
    const low=parseNumber(String(fd.get('lowStock')||'0')||'0',{allowZero:true}); if(low===null) return fail(tr('badNumber'));
    if(pid){
      modalHtml='';
      mutate(()=>{ const p=state.products.find(x=>x.id===pid)!; Object.assign(p,{name,barcode,category:String(fd.get('category')||'').trim(),location:String(fd.get('location')||'').trim(),cost,lowStock:low,supplier:String(fd.get('supplier')||'').trim(),updatedAt:new Date().toISOString()}); },tr('saved'));
    } else {
      if(!canAddProduct(state)){ paywallModal(); return; }
      const qty=parseQty(String(fd.get('qty')||'0')||'0'); if(qty===null) return fail(tr('badNumber'));
      const expiryRaw=String(fd.get('expiry')||'');
      if(expiryRaw&&!isValidDateStr(expiryRaw)) return fail(tr('badDate'));
      const p:Product={id:uid(),name,barcode,category:String(fd.get('category')||'').trim(),location:String(fd.get('location')||'').trim(),cost,lowStock:low,supplier:String(fd.get('supplier')||'').trim(),createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()};
      modalHtml='';
      mutate(()=>{ state.products.push(p); state.settings.onboarded=true;
        if(qty>0||expiryRaw) state.batches.push({id:uid(),productId:p.id,qty,expiry:expiryRaw||null,receivedAt:todayStr(),note:''});
        expandedId=p.id; view='stock'; },expiryRaw&&daysUntil(expiryRaw)<0?tr('pastExpiry'):tr('saved')+' ✓');
    }
    return;
  }
  if(form.id==='batch-form'){
    const pid=form.dataset.pid!; const bid=form.dataset.bid||'';
    const qty=parseQty(String(fd.get('qty')||'')); if(qty===null) return fail(tr('badNumber'));
    const expiryRaw=String(fd.get('expiry')||'');
    if(expiryRaw&&!isValidDateStr(expiryRaw)) return fail(tr('badDate'));
    modalHtml='';
    mutate(()=>{
      if(bid){ const b=state.batches.find(x=>x.id===bid)!; b.qty=qty; b.expiry=expiryRaw||null; b.note=String(fd.get('note')||'').trim(); }
      else state.batches.push({id:uid(),productId:pid,qty,expiry:expiryRaw||null,receivedAt:todayStr(),note:String(fd.get('note')||'').trim()});
      expandedId=pid;
    },expiryRaw&&daysUntil(expiryRaw)<0?tr('pastExpiry'):tr('saved')+' ✓',true);
  }
});
document.addEventListener('keydown',e=>{ if(e.key==='Escape'&&modalHtml) closeModal(); });

async function init(){
  state=await loadState();
  // Screenshot/demo deep-link support for store assets: ?demo=en|he&view=home
  const params=new URLSearchParams(location.search);
  if(import.meta.env.DEV&&params.get('demo')){ state=demoState(params.get('demo')==='he'?'he':'en',params.get('demo')==='he'?'ILS':'USD'); if(params.get('shop')) state.settings.shopName=params.get('shop')!; }
  const v=params.get('view'); if(v&&['home','stock','count','reorder','settings'].includes(v)) view=v as typeof view;
  if(params.get('expand')&&state.products[0]) expandedId=state.products[0].id;
  render();
  if(isNative()){
    const active=await billingActive();
    if(active&&!state.settings.pro){ state.settings.pro=true; state.settings.proCheckedAt=new Date().toISOString(); persist(); render(); }
    void refreshBillingPrice();
  }
  scheduleNotifs();
}
void init();
