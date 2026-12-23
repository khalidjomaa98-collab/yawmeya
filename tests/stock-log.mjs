import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
let rendered=0,reply;const calls=[];
const ui={modal:null,dshop:'all'},S={shops:[{id:'a',name:'محل أ'},{id:'b',name:'محل ب'}],devices:[{id:'d',name:'Honor',shopId:'b',qty:20}],sales:[]};
const ctx={window:{},document:{addEventListener(){}},ui,S,me:{id:'o',role:'admin'},DEMO:false,
 device:id=>S.devices.find(d=>d.id===id),shop:id=>S.shops.find(s=>s.id===id),user:id=>id==='o'?{name:'هشام'}:null,
 esc:s=>String(s??'').replace(/</g,'&lt;'),nf:n=>String(n),tm:()=>'1:00',dayOf:t=>new Date(t).toISOString().slice(0,10),dayLabel:d=>d,
 sheet:(h,b)=>h+b,render:()=>rendered++,must:r=>{if(r.error)throw r.error;return r.data;},
 sb:{rpc:(name,args)=>{calls.push([name,args]);return reply();}},setTimeout,clearTimeout,console};
vm.createContext(ctx);vm.runInContext(fs.readFileSync('docs/commerce.js','utf8')+';globalThis.C=window.HCashCommerce;',ctx);
const A={},F={},C=ctx.C;C.install(A,F);
const row=(o)=>({id:o.kind,device_id:'d',name:'Honor',shop_id:'b',actor_id:'o',changes:{},sale_id:null,price:null,inferred:false,...o});
reply=async()=>({data:[
 row({kind:'edit',at:'2026-11-22T10:00:00Z',before:20,after:20,changes:{shop_id:['a','b'],sell_price:[800,810]}}),
 row({kind:'restock',at:'2026-11-21T10:00:00Z',before:0,after:20}),
 row({kind:'sale',at:'2026-11-19T10:00:00Z',before:2,after:0,sale_id:'s1',price:900}),
 row({kind:'add',at:'2026-11-09T10:00:00Z',before:0,after:2,inferred:true,name:'<x>',actor_id:null})]});
A.stockLog('d');assert.match(C.modal(ui.modal),/بيحمّل/);await new Promise(r=>setTimeout(r));
assert.equal(calls[0][0],'hcash_stock_log');assert.equal(calls[0][1].p_device,'d');assert.equal(rendered,1);
let html=C.modal(ui.modal);
for(const t of ['+20','−2','+2','محل أ ← محل ب','800 ← 810','sale:s1','محسوبة','<b class="num">22</b>'])assert(html.includes(t),t);
A.stockTab('in');html=C.modal(ui.modal);assert(html.includes('+20')&&!html.includes('sale:s1'));
A.stockLog('');await new Promise(r=>setTimeout(r));assert(C.modal(ui.modal).includes('&lt;x>'));
ui.dshop='a';assert(C.modal(ui.modal).includes('مفيش حركات'));ui.dshop='all';
reply=async()=>({error:Error('net')});A.stockLog('d');await new Promise(r=>setTimeout(r));assert.match(C.modal(ui.modal),/جرّب تاني/);
ctx.me.role='cashier';assert.equal(A.stockLog('d'),false);assert.equal(C.modal(ui.modal),'');
console.log('PASS: stock log loading, movements, changes, filters, errors and owner-only access');
