import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync('docs/app.js','utf8');
const alert={hidden:true,dataset:{},innerHTML:'',replaceChildren(){this.innerHTML='';}};
const storage=new Map();
const context={
  APP_VERSION:43,DEMO:false,me:{id:'worker',role:'cashier'},S:{notes:[]},ui:{tab:'kenash'},
  document:{getElementById:()=>alert},lsGet:key=>storage.get(key),lsSet:(key,value)=>storage.set(key,value),
  upsert(rows,value){const index=rows.findIndex(n=>n.id===value.id);if(index<0)rows.push(value);else rows[index]=value;},
  isNative:()=>true,render(){},Attendance:{backToToday(){}},
};
context.A={closeModal(){context.ui.modal=null;},hrBack(){context.ui.hr=false;}};
vm.createContext(context);
vm.runInContext(source.slice(source.indexOf('const mapNote ='),source.indexOf('const extraDays =')),context);
vm.runInContext(source.slice(source.indexOf('const shownReleases ='),source.indexOf('const replay =')),context);
vm.runInContext(`var RELEASE_NOTES=[
  {version:42,changes:['all-42',{t:'admin-42',roles:['admin']}]},
  {version:43,changes:['all-43',{t:'till-43',roles:['admin','cashier']}]},
  {version:44,changes:[{t:'admin-44',roles:['admin']}]}];`,context);

const note=(id,recipient_id,read=false)=>({id,recipient_id,kind:'personal',read,text:'sample',ts:'2026-11-12T10:00Z'});
context.receivePersonalMessages([note('other','another-worker')]);
assert.equal(context.S.notes.length,0);
assert.equal(alert.hidden,true);
context.receivePersonalMessages([note('mine','worker'),note('mine','worker')]);
assert.equal(context.S.notes.length,1);
assert.match(alert.innerHTML,/رسالة جديدة من الإدارة/);
context.receivePersonalMessages([note('mine','worker',true),note('mine','worker')]);
assert.equal(alert.hidden,true,'stale push data must not reopen a read notification');

vm.runInContext(source.slice(source.indexOf('  dismissMessageAlert(){'),source.indexOf('  inbox(){')).replace(/^/, 'Object.assign(A,{')+'});',context);
context.receivePersonalMessages([note('new','worker')]);
context.A.dismissMessageAlert();
context.receivePersonalMessages([note('new','worker')]);
assert.equal(alert.hidden,true,'dismissal survives a repeated push');
context.receivePersonalMessages([note('second','worker')]);
assert.equal(alert.hidden,false,'new messages still alert');
context.A.hideMessage('second');
context.syncMessageAlert();
assert.equal(alert.hidden,true);
assert.equal(vm.runInContext("visibleMessages().some(n=>n.id==='second')",context),false);
assert.equal(context.S.notes.length,3,'hiding preserves the original message');
context.A.restoreMessage('second');
assert.equal(vm.runInContext("visibleMessages().some(n=>n.id==='second')",context),true);
context.A.hideMessage('second');
context.me={id:'another-worker',role:'staff'};
assert.equal(vm.runInContext("messagePreference('hidden').size",context),0);
context.me={id:'worker',role:'cashier'};

storage.set('hcash-seen-release:worker','41');
context.offerReleaseNotes();
assert.equal(context.ui.modal.kind,'releaseNotes');
assert.equal(context.ui.modal.lastSeen,41);
context.goBackInApp();
context.offerReleaseNotes();
assert.equal(context.ui.modal,null,'the same release opens only once');
context.me={id:'manager',role:'admin'};
context.offerReleaseNotes();
assert.equal(context.ui.modal.lastSeen,0,'release history is scoped to each account');
context.goBackInApp();
context.goBackInApp();
assert.deepEqual(JSON.parse(JSON.stringify(context.releaseNotesFor('cashier',41))),[{version:42,changes:['all-42']},{version:43,changes:['all-43','till-43']}],'cashiers do not see admin-only changes');
assert.deepEqual(JSON.parse(JSON.stringify(context.releaseNotesFor('admin',0))),[{version:43,changes:['all-43','till-43']}],'a first sign-in sees the current release only');
context.APP_VERSION=44;
context.me={id:'new-staff',role:'staff'};
context.offerReleaseNotes();
assert.equal(context.ui.modal,null,'nothing to show this role means no sheet');
assert.equal(storage.get('hcash-seen-release:new-staff'),'44','and the release is still marked as seen');
context.me={id:'manager',role:'admin'};
context.ui.hr=true;
context.goBackInApp();
assert.equal(context.ui.hr,false);
context.ui.tab='notes';
vm.runInContext("previousTabs.push('dev')",context);
context.goBackInApp();
assert.equal(context.ui.tab,'dev');
context.goBackInApp();
assert.equal(context.ui.tab,'kenash');
console.log('PASS: private alerts, deduplication, per-account, role-aware release notes and app Back navigation');
