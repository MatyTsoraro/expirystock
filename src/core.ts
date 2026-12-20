export type Lang = 'en' | 'he';
export interface Product { id:string; name:string; barcode:string; category:string; location:string; cost:number; lowStock:number; supplier:string; createdAt:string; updatedAt:string; }
export interface Batch { id:string; productId:string; qty:number; expiry:string|null; receivedAt:string; note:string; }
export interface Settings { lang:Lang; currency:string; shopName:string; notifications:boolean; onboarded:boolean; pro:boolean; proCheckedAt:string|null; snoozed:Record<string,string>; }
export interface AppState { version:1; products:Product[]; batches:Batch[]; settings:Settings; }
export const FREE_LIMIT = 50;
export const PRO_PRODUCT_ID = 'expirystock_pro_monthly';
export const PRO_PLAN_ID = 'monthly';
export const uid = () => Math.random().toString(36).slice(2,9) + Date.now().toString(36);
export const defaultState = (): AppState => ({ version:1, products:[], batches:[], settings:{ lang:'en', currency:'USD', shopName:'', notifications:false, onboarded:false, pro:false, proCheckedAt:null, snoozed:{} } });

/** Forgiving number parser: accepts 12, 12.5, 12,5, 1,234.5, 1.234,5, spaces, currency symbols. Returns null on garbage/negative/huge. */
export function parseNumber(raw: unknown, opts:{allowZero?:boolean; max?:number}={}): number|null {
  if (typeof raw === 'number') raw = String(raw);
  if (typeof raw !== 'string') return null;
  let s = raw.trim().replace(/[\s\u00a0₪$€£¥]/g,'');
  if (!s) return null;
  if (/^-/.test(s)) return null;
  if (!/^[\d.,]+$/.test(s)) return null;
  if (/^[.,]|[.,]$/.test(s) || /[.,]{2}/.test(s)) return null;
  const commaCount=(s.match(/,/g)||[]).length, dotCount=(s.match(/\./g)||[]).length;
  if (commaCount>1 && dotCount===0 && !/^\d{1,3}(,\d{3})+$/.test(s)) return null;
  if (dotCount>1 && commaCount===0 && !/^\d{1,3}(\.\d{3})+$/.test(s)) return null;
  if (commaCount>1 && dotCount>0 && !/^\d{1,3}(,\d{3})+\.\d+$/.test(s) && !/^\d{1,3}(\.\d{3})+,\d+$/.test(s)) return null;
  const lastDot = s.lastIndexOf('.'), lastComma = s.lastIndexOf(',');
  if (lastDot >= 0 && lastComma >= 0) {
    // last separator is decimal, other is thousands
    if (lastComma > lastDot) s = s.replace(/\./g,'').replace(',','.');
    else s = s.replace(/,/g,'');
  } else if (lastComma >= 0) {
    const parts = s.split(',');
    // 1,234 -> thousands if exactly 3 digits after and integer part short? Ambiguous.
    // Treat single comma with 1-2 trailing digits as decimal; 3 trailing digits as thousands only if no leading zero pattern like 0,500 (=0.5 in many locales -> decimal)
    if (parts.length === 2 && parts[1]!.length === 3 && parts[0] !== '0' && parts[0]!.length <= 3 && !/^0/.test(parts[0]!)) s = parts.join('');
    else if (parts.length === 2) s = parts.join('.');
    else s = s.replace(/,/g,'');
  } else if (lastDot >= 0) {
    const parts = s.split('.');
    if (parts.length > 2) s = parts.slice(0,-1).join('') + '.' + parts[parts.length-1];
  }
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  if (n < 0) return null;
  if (n === 0 && !opts.allowZero) return null;
  const max = opts.max ?? 1_000_000_000;
  if (n > max) return null;
  return Math.round(n * 1000) / 1000;
}
export function parseQty(raw: unknown): number|null { const n = parseNumber(raw,{allowZero:true,max:10_000_000}); return n===null?null:Math.round(n*1000)/1000; }

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export function isValidDateStr(s: unknown): s is string {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
  const [y,m,d] = s.split('-').map(Number) as [number,number,number];
  if (m<1||m>12||d<1||d>31) return false;
  const dt = new Date(Date.UTC(y,m-1,d));
  return dt.getUTCFullYear()===y && dt.getUTCMonth()===m-1 && dt.getUTCDate()===d;
}
export function todayStr(now = new Date()): string {
  const y=now.getFullYear(), m=String(now.getMonth()+1).padStart(2,'0'), d=String(now.getDate()).padStart(2,'0');
  return `${y}-${m}-${d}`;
}
/** Whole days from today (local) to expiry date. Negative = expired. Pure calendar math, DST-safe. */
export function daysUntil(expiry: string, today = todayStr()): number {
  const [y1,m1,d1]=today.split('-').map(Number) as [number,number,number];
  const [y2,m2,d2]=expiry.split('-').map(Number) as [number,number,number];
  return Math.round((Date.UTC(y2,m2-1,d2)-Date.UTC(y1,m1-1,d1))/86400000);
}
export function addDays(dateStr:string, days:number):string{
  const [y,m,d]=dateStr.split('-').map(Number) as [number,number,number];
  const dt=new Date(Date.UTC(y,m-1,d+days));
  return dt.toISOString().slice(0,10);
}
export type ExpiryBucket='expired'|'d7'|'d30'|'ok'|'none';
export function bucket(expiry:string|null, today=todayStr()):ExpiryBucket{
  if(!expiry) return 'none';
  const d=daysUntil(expiry,today);
  if(d<0) return 'expired'; if(d<=7) return 'd7'; if(d<=30) return 'd30'; return 'ok';
}
export const productQty=(state:AppState,pid:string)=>state.batches.filter(b=>b.productId===pid).reduce((a,b)=>a+b.qty,0);
export const batchesOf=(state:AppState,pid:string)=>state.batches.filter(b=>b.productId===pid).slice().sort((a,b)=>{
  if(a.expiry&&b.expiry) return a.expiry.localeCompare(b.expiry);
  if(a.expiry) return -1; if(b.expiry) return 1; return a.receivedAt.localeCompare(b.receivedAt);
});
export interface ExpiryRow{product:Product;batch:Batch;days:number;value:number;}
export function expiryRows(state:AppState,today=todayStr()):ExpiryRow[]{
  const byId=new Map(state.products.map(p=>[p.id,p]));
  return state.batches.filter(b=>b.expiry&&b.qty>0&&byId.has(b.productId))
    .map(b=>{const p=byId.get(b.productId)!;return{product:p,batch:b,days:daysUntil(b.expiry!,today),value:b.qty*p.cost};})
    .sort((a,b)=>a.days-b.days||b.value-a.value);
}
export function valueAtRisk(state:AppState,withinDays=30,today=todayStr()):number{
  return expiryRows(state,today).filter(r=>r.days<=withinDays).reduce((a,r)=>a+r.value,0);
}
export const lowStockProducts=(state:AppState)=>state.products.filter(p=>p.lowStock>0&&productQty(state,p.id)<=p.lowStock);
export function canAddProduct(state:AppState):boolean{return state.settings.pro||state.products.length<FREE_LIMIT;}

/** Adjust total quantity by delta using FEFO for decreases. Returns new batches array (immutable-ish). */
export function adjustQty(state:AppState,pid:string,delta:number):Batch[]{
  let batches=state.batches.map(b=>({...b}));
  if(delta<0){
    let remaining=-delta;
    const ordered=batchesOf({...state,batches},pid);
    for(const ob of ordered){
      if(remaining<=0) break;
      const b=batches.find(x=>x.id===ob.id)!;
      const take=Math.min(b.qty,remaining); b.qty=Math.round((b.qty-take)*1000)/1000; remaining-=take;
    }
  } else if(delta>0){
    const ordered=batchesOf({...state,batches},pid);
    // Add to latest-expiry batch (new stock), else no-expiry, else create batch
    const fresh=ordered.filter(b=>!b.expiry||daysUntil(b.expiry)>=0); const target=[...fresh].reverse().find(b=>b.expiry)||fresh.find(b=>!b.expiry);
    if(target){const b=batches.find(x=>x.id===target.id)!;b.qty=Math.round((b.qty+delta)*1000)/1000;}
    else batches.push({id:uid(),productId:pid,qty:delta,expiry:null,receivedAt:todayStr(),note:''});
  }
  return batches;
}
/** Set total quantity to counted value, FEFO-adjusting difference. */
export function setQty(state:AppState,pid:string,counted:number):Batch[]{
  const cur=productQty(state,pid); return adjustQty(state,pid,Math.round((counted-cur)*1000)/1000);
}
export function suggestedReorder(state:AppState,p:Product):number{
  const q=productQty(state,p.id); return Math.max(1, Math.ceil(p.lowStock*2-q));
}
export function csvEscape(v:unknown):string{let s=String(v??''); if(/^[=+\-@\t\r]/.test(s)) s="'"+s;return /[",\n\r]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;}
export function countCsv(state:AppState,counted:Record<string,number>):string{
  const rows=[['product','barcode','category','location','system_qty','counted_qty','variance','cost','value_counted'].join(',')];
  for(const p of state.products){
    const sys=productQty(state,p.id); const c=counted[p.id]??sys;
    rows.push([p.name,p.barcode,p.category,p.location,sys,c,Math.round((c-sys)*1000)/1000,p.cost,Math.round(c*p.cost*100)/100].map(csvEscape).join(','));
  }
  return rows.join('\n');
}
export function inventoryCsv(state:AppState):string{
  const rows=[['product','barcode','category','location','qty','cost','value','low_stock_threshold','nearest_expiry'].join(',')];
  for(const p of state.products){
    const q=productQty(state,p.id); const bs=batchesOf(state,p.id).filter(b=>b.expiry&&b.qty>0);
    rows.push([p.name,p.barcode,p.category,p.location,q,p.cost,Math.round(q*p.cost*100)/100,p.lowStock,bs[0]?.expiry??''].map(csvEscape).join(','));
  }
  return rows.join('\n');
}

function cleanStr(v:unknown,max=200):string{return typeof v==='string'?v.slice(0,max):'';}
/** Strict import validation. Returns normalized state or throws with reason. Never partially applies. */
export function validateImport(data:unknown):AppState{
  if(!data||typeof data!=='object') throw new Error('not-object');
  const d=data as Record<string,unknown>;
  // Accept either raw state or wrapped {app:'expirystock', state:{...}}
  const root=(d.state&&typeof d.state==='object')?(d.state as Record<string,unknown>):d;
  if(!Array.isArray(root.products)||!Array.isArray(root.batches)) throw new Error('missing-arrays');
  if(root.products.length>100000||root.batches.length>500000) throw new Error('too-large');
  const products:Product[]=[]; const ids=new Set<string>();
  for(const raw of root.products){
    if(!raw||typeof raw!=='object') throw new Error('bad-product');
    const p=raw as Record<string,unknown>;
    const name=cleanStr(p.name,120).trim(); if(!name) throw new Error('product-no-name');
    let id=cleanStr(p.id,64)||uid(); if(ids.has(id)) id=uid(); ids.add(id);
    const cost=parseNumber(p.cost??0,{allowZero:true,max:10_000_000}); if(cost===null) throw new Error('bad-cost');
    const low=parseNumber(p.lowStock??0,{allowZero:true,max:10_000_000}); if(low===null) throw new Error('bad-low');
    products.push({id,name,barcode:cleanStr(p.barcode,64).trim(),category:cleanStr(p.category,60),location:cleanStr(p.location,60),cost,lowStock:low,supplier:cleanStr(p.supplier,80),createdAt:cleanStr(p.createdAt,40)||new Date().toISOString(),updatedAt:cleanStr(p.updatedAt,40)||new Date().toISOString()});
  }
  const batches:Batch[]=[]; const bids=new Set<string>();
  for(const raw of root.batches){
    if(!raw||typeof raw!=='object') throw new Error('bad-batch');
    const b=raw as Record<string,unknown>;
    const pid=cleanStr(b.productId,64); if(!ids.has(pid)) throw new Error('batch-orphan');
    const qty=parseQty(b.qty); if(qty===null) throw new Error('bad-qty');
    let expiry:string|null=null;
    if(b.expiry!==null&&b.expiry!==undefined&&b.expiry!==''){ if(!isValidDateStr(b.expiry)||Number(b.expiry.slice(0,4))>2100) throw new Error('bad-expiry'); expiry=b.expiry; }
    let id=cleanStr(b.id,64)||uid(); if(bids.has(id)) id=uid(); bids.add(id);
    batches.push({id,productId:pid,qty,expiry,receivedAt:isValidDateStr(b.receivedAt)?b.receivedAt:todayStr(),note:cleanStr(b.note,120)});
  }
  const base=defaultState();
  const s=(root.settings&&typeof root.settings==='object')?(root.settings as Record<string,unknown>):{};
  const settings:Settings={...base.settings,
    lang:s.lang==='he'?'he':'en',
    currency:/^[A-Z]{3}$/.test(cleanStr(s.currency,3))?cleanStr(s.currency,3):'USD',
    shopName:cleanStr(s.shopName,80), notifications:s.notifications===true, onboarded:true,
    pro:false, proCheckedAt:null, snoozed:{}};
  return {version:1,products,batches,settings};
}
export function demoState(lang:Lang,currency:string):AppState{
  const t=todayStr(); const st=defaultState(); st.settings.lang=lang; st.settings.currency=currency; st.settings.onboarded=true;
  const mk=(name:string,barcode:string,category:string,location:string,cost:number,low:number,batches:[number,string|null][]):void=>{
    const p:Product={id:uid(),name,barcode,category,location,cost,lowStock:low,supplier:'',createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()};
    st.products.push(p);
    for(const [qty,exp] of batches) st.batches.push({id:uid(),productId:p.id,qty,expiry:exp,receivedAt:t,note:''});
  };
  if(lang==='he'){
    mk('שק מזון לכלב 15 ק״ג','7290000000017','מזון','מחסן אחורי',210,3,[[4,addDays(t,9)],[8,addDays(t,120)]]);
    mk('מזון לחתול 2 ק״ג','7290000000024','מזון','מדף 2',64,5,[[3,addDays(t,25)]]);
    mk('חול לחתול 10 ליטר','7290000000031','ציוד','מדף 3',38,4,[[2,null]]);
    mk('חטיפי כלב','7290000000048','חטיפים','ליד הקופה',12,10,[[6,addDays(t,-2)],[20,addDays(t,60)]]);
    mk('שמפו לחיות','7290000000055','טיפוח','מדף 4',27,3,[[9,addDays(t,200)]]);
  } else {
    mk('Dog food bag 15 kg','4006381333931','Food','Back room',58,3,[[4,addDays(t,9)],[8,addDays(t,120)]]);
    mk('Cat food 2 kg','4006381333948','Food','Shelf 2',18,5,[[3,addDays(t,25)]]);
    mk('Cat litter 10 L','4006381333955','Supplies','Shelf 3',11,4,[[2,null]]);
    mk('Dog treats','4006381333962','Treats','By till',4,10,[[6,addDays(t,-2)],[20,addDays(t,60)]]);
    mk('Pet shampoo','4006381333979','Care','Shelf 4',8,3,[[9,addDays(t,200)]]);
  }
  return st;
}
