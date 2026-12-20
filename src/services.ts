import { Capacitor } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';
import { Share } from '@capacitor/share';
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { LocalNotifications } from '@capacitor/local-notifications';
import { BarcodeScanner } from '@capacitor-mlkit/barcode-scanning';
import { NativePurchases, PURCHASE_TYPE } from '@capgo/native-purchases';
import { AppState, defaultState, validateImport, expiryRows, addDays, todayStr, PRO_PRODUCT_ID, PRO_PLAN_ID } from './core';

const KEY='expirystock.state.v1'; const BACKUP_KEY='expirystock.state.backup.v1';
export async function loadState():Promise<AppState>{
  try{
    const {value}=await Preferences.get({key:KEY});
    if(value){ try{ const s=validateImport(JSON.parse(value)); // preserve pro/onboarded from raw
      const raw=JSON.parse(value); if(raw?.settings){ s.settings.pro=raw.settings.pro===true; s.settings.onboarded=raw.settings.onboarded===true; s.settings.snoozed=raw.settings.snoozed&&typeof raw.settings.snoozed==='object'?raw.settings.snoozed:{}; s.settings.proCheckedAt=raw.settings.proCheckedAt??null; }
      return s; }catch{ /* fall through to backup */ } }
    const bak=await Preferences.get({key:BACKUP_KEY});
    if(bak.value){ try{ const st=validateImport(JSON.parse(bak.value)); const raw=JSON.parse(bak.value); if(raw?.settings){st.settings.pro=raw.settings.pro===true;st.settings.onboarded=raw.settings.onboarded===true;} return st; }catch{} }
  }catch{}
  try{ const ls=localStorage.getItem(KEY); if(ls){ const st=validateImport(JSON.parse(ls)); const raw=JSON.parse(ls); if(raw?.settings){st.settings.pro=raw.settings.pro===true;st.settings.onboarded=raw.settings.onboarded===true;st.settings.snoozed=raw.settings.snoozed??{};} return st; } }catch{}
  const st=defaultState();
  try{ const loc=navigator.language||'en'; if(loc.toLowerCase().startsWith('he')){ st.settings.lang='he'; st.settings.currency='ILS'; }
    else if(/-(GB)$/i.test(loc)) st.settings.currency='GBP'; else if(/-(DE|FR|ES|IT|NL|PT|IE|AT|BE|FI|GR)$/i.test(loc)) st.settings.currency='EUR'; }catch{}
  return st;
}
let lastBackupAt=0;
export function saveState(state:AppState){
  const json=JSON.stringify(state);
  try{ localStorage.setItem(KEY,json); }catch{}
  void (async()=>{
    try{
      if(Date.now()-lastBackupAt>60000){ lastBackupAt=Date.now();
        const prev=await Preferences.get({key:KEY});
        if(prev.value&&prev.value!==json) await Preferences.set({key:BACKUP_KEY,value:prev.value});
      }
      await Preferences.set({key:KEY,value:json});
    }catch{}
  })();
}
export async function saveSafetyCopy(state:AppState){ try{ await Preferences.set({key:BACKUP_KEY,value:JSON.stringify(state)}); }catch{} }

export function beepAndVibrate(){
  try{ navigator.vibrate?.(60); }catch{}
  try{
    const Ctx=window.AudioContext||(window as unknown as {webkitAudioContext:typeof AudioContext}).webkitAudioContext;
    const ctx=new Ctx(); const o=ctx.createOscillator(); const g=ctx.createGain();
    o.frequency.value=1320; o.type='sine'; g.gain.setValueAtTime(0.12,ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001,ctx.currentTime+0.15);
    o.connect(g).connect(ctx.destination); o.start(); o.stop(ctx.currentTime+0.16);
  }catch{}
}

export async function shareText(title:string,text:string):Promise<boolean>{
  try{
    if(Capacitor.isNativePlatform()){ await Share.share({title,text,dialogTitle:title}); return true; }
    if(navigator.share){ await navigator.share({title,text}); return true; }
  }catch{ return false; }
  try{ await navigator.clipboard.writeText(text); return true; }catch{ return false; }
}
export async function shareFile(filename:string,content:string,mime='text/plain'):Promise<boolean>{
  try{
    if(Capacitor.isNativePlatform()){
      const res=await Filesystem.writeFile({path:filename,data:content,directory:Directory.Cache,encoding:Encoding.UTF8});
      await Share.share({title:filename,url:res.uri,dialogTitle:filename});
      return true;
    }
  }catch{ /* fall through to download */ }
  try{
    const blob=new Blob([content],{type:mime}); const url=URL.createObjectURL(blob);
    const a=document.createElement('a'); a.href=url; a.download=filename; a.click();
    setTimeout(()=>URL.revokeObjectURL(url),4000); return true;
  }catch{ return false; }
}

/** Native ML Kit scan; returns barcode string or null. Throws 'denied' on permission denial. */
export async function scanNative():Promise<string|null>{
  const perm=await BarcodeScanner.requestPermissions();
  if(perm.camera!=='granted'&&perm.camera!=='limited') throw new Error('denied');
  const {barcodes}=await BarcodeScanner.scan();
  const code=barcodes[0]?.rawValue||barcodes[0]?.displayValue||null;
  if(code) beepAndVibrate();
  return code;
}
export const isNative=()=>Capacitor.isNativePlatform();

function notifId(batchId:string,lead:number):number{
  let h=0; const s=batchId+':'+lead; for(let i=0;i<s.length;i++) h=(h*31+s.charCodeAt(i))|0;
  return Math.abs(h%2000000000)+1;
}
export async function syncNotifications(state:AppState,titleFor:(name:string,days:number)=>string,requestPermission=false):Promise<boolean>{
  if(!isNative()) return false;
  try{
    const pending=await LocalNotifications.getPending();
    if(pending.notifications.length) await LocalNotifications.cancel({notifications:pending.notifications.map(n=>({id:n.id}))});
    if(!state.settings.notifications) return true;
    const perm=requestPermission?await LocalNotifications.requestPermissions():await LocalNotifications.checkPermissions();
    if(perm.display!=='granted') return false;
    const today=todayStr(); const toSchedule=[];
    for(const row of expiryRows(state,today)){
      if(row.days<0) continue;
      // Urgent: expires today/tomorrow (or lead date already passed) -> alert today 09:00, or in 2 min if past 09:00. Never silent.
      if(row.days<=1){
        const [y,m,d]=today.split('-').map(Number) as [number,number,number];
        let at=new Date(y,m-1,d,9,0,0);
        if(at.getTime()<=Date.now()) at=new Date(Date.now()+2*60000);
        toSchedule.push({id:notifId(row.batch.id,0),title:'ExpiryStock',body:titleFor(row.product.name,row.days),schedule:{at},smallIcon:'ic_stat_icon'});
      }
      for(const lead of [30,7,1]){
        const fireDate=addDays(row.batch.expiry!, -lead);
        if(fireDate<=today) continue;
        const [y,m,d]=fireDate.split('-').map(Number) as [number,number,number];
        const at=new Date(y,m-1,d,9,0,0);
        if(at.getTime()<=Date.now()) continue;
        toSchedule.push({id:notifId(row.batch.id,lead),title:'ExpiryStock',body:titleFor(row.product.name,lead),schedule:{at},smallIcon:'ic_stat_icon'});
        if(toSchedule.length>=60) break;
      }
      if(toSchedule.length>=60) break;
    }
    if(toSchedule.length) await LocalNotifications.schedule({notifications:toSchedule});
    return true;
  }catch{ return false; }
}

export interface BillingResult{available:boolean;priceString?:string;active?:boolean;error?:string;}
export async function billingProduct():Promise<BillingResult>{
  if(!isNative()) return {available:false,error:'web'};
  try{
    const {products}=await NativePurchases.getProducts({productIdentifiers:[PRO_PRODUCT_ID],productType:PURCHASE_TYPE.SUBS});
    const p=products[0];
    if(!p) return {available:false,error:'not-found'};
    return {available:true,priceString:p.priceString};
  }catch(e){ return {available:false,error:String(e)}; }
}
export async function billingActive():Promise<boolean>{
  if(!isNative()) return false;
  try{
    const {purchases}=await NativePurchases.getPurchases({productType:PURCHASE_TYPE.SUBS});
    return purchases.some(p=>{
      const ids=[(p as {productIdentifier?:string}).productIdentifier,(p as {productId?:string}).productId];
      if(!ids.includes(PRO_PRODUCT_ID)) return false;
      if(p.isActive===true) return true;
      if(p.expirationDate) return new Date(p.expirationDate).getTime()>Date.now();
      return true; // Play only returns currently-owned subs from getPurchases
    });
  }catch{ return false; }
}
export async function billingPurchase():Promise<BillingResult>{
  if(!isNative()) return {available:false,error:'web'};
  try{
    await NativePurchases.purchaseProduct({productIdentifier:PRO_PRODUCT_ID,planIdentifier:PRO_PLAN_ID,productType:PURCHASE_TYPE.SUBS});
    const active=await billingActive();
    return {available:true,active};
  }catch(e){ return {available:true,active:false,error:String(e)}; }
}
export async function billingRestore():Promise<boolean>{
  if(!isNative()) return false;
  try{ await NativePurchases.restorePurchases(); }catch{}
  return billingActive();
}
