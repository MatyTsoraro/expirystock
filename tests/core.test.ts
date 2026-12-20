import { describe,it,expect } from 'vitest';
import { parseNumber,parseQty,daysUntil,addDays,bucket,validateImport,adjustQty,setQty,productQty,canAddProduct,FREE_LIMIT,defaultState,demoState,countCsv,csvEscape,expiryRows,valueAtRisk,suggestedReorder } from '../src/core';

describe('number parsing',()=>{
  it('accepts dot and comma decimals',()=>{expect(parseNumber('12.5')).toBe(12.5);expect(parseNumber('12,5')).toBe(12.5);expect(parseNumber('0,5')).toBe(0.5);});
  it('accepts thousands separators',()=>{expect(parseNumber('1,234.5')).toBe(1234.5);expect(parseNumber('1.234,5')).toBe(1234.5);expect(parseNumber('1,000')).toBe(1000);});
  it('rejects garbage, negative, huge',()=>{expect(parseNumber('abc')).toBeNull();expect(parseNumber('-5')).toBeNull();expect(parseNumber('1e9')).toBeNull();expect(parseNumber('99999999999')).toBeNull();expect(parseNumber('')).toBeNull();});
  it('zero handling',()=>{expect(parseNumber('0')).toBeNull();expect(parseNumber('0',{allowZero:true})).toBe(0);expect(parseQty('0')).toBe(0);});
});
describe('date math',()=>{
  it('today/tomorrow/expired',()=>{expect(daysUntil('2026-12-20','2026-12-20')).toBe(0);expect(daysUntil('2026-12-21','2026-12-20')).toBe(1);expect(daysUntil('2026-12-19','2026-12-20')).toBe(-1);});
  it('month/year/leap boundaries',()=>{expect(daysUntil('2027-01-01','2026-12-31')).toBe(1);expect(daysUntil('2028-02-29','2028-02-28')).toBe(1);expect(daysUntil('2028-03-01','2028-02-28')).toBe(2);expect(addDays('2026-12-20',90)).toBe('2027-03-20');});
  it('buckets',()=>{expect(bucket('2026-12-19','2026-12-20')).toBe('expired');expect(bucket('2026-12-27','2026-12-20')).toBe('d7');expect(bucket('2027-01-19','2026-12-20')).toBe('d30');expect(bucket(null)).toBe('none');});
});
describe('import validation',()=>{
  it('accepts valid backup',()=>{const s=demoState('en','USD');const out=validateImport({app:'expirystock',state:s});expect(out.products.length).toBe(s.products.length);});
  it('rejects bad files without partial data',()=>{
    expect(()=>validateImport(null)).toThrow();expect(()=>validateImport({})).toThrow();
    expect(()=>validateImport({products:[{name:'x'}],batches:[{productId:'nope',qty:1}]})).toThrow();
    expect(()=>validateImport({products:[{id:'a',name:'x',cost:'abc'}],batches:[]})).toThrow();
    const s=demoState('en','USD');(s.batches[0] as any).expiry='2026-02-30';expect(()=>validateImport(s)).toThrow();
    const s2=demoState('en','USD');(s2.batches[0] as any).qty=-3;expect(()=>validateImport(s2)).toThrow();
  });
  it('never imports pro entitlement',()=>{const s=demoState('en','USD');(s.settings as any).pro=true;expect(validateImport(s).settings.pro).toBe(false);});
});
describe('quantity FEFO',()=>{
  it('decrease consumes earliest expiry first',()=>{
    const s=demoState('en','USD');const p=s.products[0]!;
    const before=s.batches.filter(b=>b.productId===p.id).sort((a,b)=>(a.expiry||'').localeCompare(b.expiry||''));
    const out=adjustQty(s,p.id,-5);
    const after=out.filter(b=>b.productId===p.id);
    expect(after.find(b=>b.id===before[0]!.id)!.qty).toBe(0);
    expect(productQty({...s,batches:out},p.id)).toBe(productQty(s,p.id)-5);
  });
  it('increase adds to latest batch; setQty works; never negative',()=>{
    const s=demoState('en','USD');const p=s.products[0]!;
    expect(productQty({...s,batches:adjustQty(s,p.id,3)},p.id)).toBe(productQty(s,p.id)+3);
    expect(productQty({...s,batches:setQty(s,p.id,2)},p.id)).toBe(2);
    expect(productQty({...s,batches:adjustQty(s,p.id,-9999)},p.id)).toBe(0);
  });
});
describe('free limit + expiry value',()=>{
  it('49/50/51 edge',()=>{
    const s=defaultState();
    for(let i=0;i<FREE_LIMIT-1;i++) s.products.push({id:'p'+i,name:'x'+i,barcode:'',category:'',location:'',cost:1,lowStock:1,supplier:'',createdAt:'',updatedAt:''});
    expect(canAddProduct(s)).toBe(true);
    s.products.push({id:'p50',name:'x',barcode:'',category:'',location:'',cost:1,lowStock:1,supplier:'',createdAt:'',updatedAt:''});
    expect(canAddProduct(s)).toBe(false);
    s.settings.pro=true;expect(canAddProduct(s)).toBe(true);
  });
  it('expiry rows sorted, value at risk',()=>{
    const s=demoState('en','USD');const rows=expiryRows(s);
    expect(rows[0]!.days).toBeLessThan(0);expect(valueAtRisk(s,30)).toBeGreaterThan(0);
    expect(suggestedReorder(s,s.products[2]!)).toBeGreaterThan(0);
  });
});
describe('csv',()=>{
  it('escapes commas/quotes/newlines',()=>{expect(csvEscape('a,"b"\nc')).toBe('"a,""b""\nc"');});
  it('count csv has header and variance',()=>{const s=demoState('en','USD');const csv=countCsv(s,{});expect(csv.split('\n')[0]).toContain('variance');});
});

describe('QA regressions',()=>{
  it('parser rejects malformed separators',()=>{
    expect(parseNumber('1,2,3')).toBeNull();expect(parseNumber('1..2')).toBeNull();
    expect(parseNumber('1,234,567')).toBe(1234567);expect(parseNumber('12,5')).toBe(12.5);
  });
  it('qty+ never adds into expired-only batch',()=>{
    const s=demoState('en','USD');const treats=s.products.find(p=>p.name==='Dog treats')!;
    // remove fresh batch, keep expired only
    s.batches=s.batches.filter(b=>!(b.productId===treats.id&&b.expiry&&b.expiry>='2027'));
    const out=adjustQty(s,treats.id,5);
    const expired=out.filter(b=>b.productId===treats.id&&b.expiry&&b.expiry<'2026-12-20');
    expect(expired[0]!.qty).toBe(6);
    expect(productQty({...s,batches:out},treats.id)).toBe(productQty(s,treats.id)+5);
  });
});
