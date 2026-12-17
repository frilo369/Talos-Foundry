import {useSyncExternalStore} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {combined,download,valid,type Entry} from './community';
import {listings} from './siteCodes';

const storage='talos.community.v1';
const desktop='__TAURI_INTERNALS__' in window;
type Cache={checked:number;entries:Entry[];changed:number;failed:number;updates:string[]};
function restore():Cache{
  try{
    const v=JSON.parse(localStorage.getItem(storage)??'null');
    if(v&&Number.isFinite(v.checked)&&v.checked<=Date.now()&&Number.isInteger(v.changed)&&Number.isInteger(v.failed)
      &&Array.isArray(v.updates)&&Array.isArray(v.entries)&&v.entries.length<=500&&v.entries.every(valid))return v;
  }catch{/* Corrupt or inaccessible storage leaves the bundled catalog usable. */}
  return {checked:0,entries:[],updates:[],changed:0,failed:0};
}
let cache=restore();
let state={...cache,plans:cache.entries.length?combined(cache.entries):listings,busy:false,error:'',desktop,
  auto:localStorage.getItem('talos.community.auto')!=='off'};
const listeners=new Set<()=>void>();
function subscribe(fn:()=>void){listeners.add(fn);return ()=>{listeners.delete(fn)}}
function update(patch:Partial<typeof state>){
  state={...state,...patch};
  listeners.forEach(fn=>fn());
}
export function useCatalog(){return useSyncExternalStore(subscribe,()=>state)}
let retry=0;
export async function refresh(){
  if(!desktop||state.busy)return;
  update({busy:true,error:''});
  try{
    const result=await download(id=>invoke<string>('blueprint_page',{id}),cache.entries);
    const fresh={...result,checked:Date.now()};
    localStorage.setItem(storage,JSON.stringify(fresh));
    cache=fresh;
    update({...fresh,plans:combined(fresh.entries)});
  }catch(e){
    retry=Date.now()+3600000;
    update({error:e instanceof DOMException?'Could not save the catalog. Previous entries kept.':'Check failed. Previous entries kept.'});
  }finally{update({busy:false})}
}
function due(){
  if(!document.hidden&&state.auto&&Date.now()>=retry&&Date.now()-cache.checked>=86400000)void refresh();
}
export function setAutomatic(auto:boolean){
  localStorage.setItem('talos.community.auto',auto?'on':'off');
  update({auto});
  due();
}
export function scheduleCatalog(){
  if(!desktop)return;
  due();
  const timer=window.setInterval(due,900000);
  window.addEventListener('online',due);
  window.addEventListener('focus',due);
  return ()=>{
    window.clearInterval(timer);
    window.removeEventListener('online',due);
    window.removeEventListener('focus',due);
  };
}
