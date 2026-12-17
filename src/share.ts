import type {Saved} from './Library';

// Paste-only URI. No server or Windows protocol registration.
const prefix='talos://layout/1/';
async function transform(blob:Blob,encode:boolean){
  const reader=blob.stream().pipeThrough(encode?new CompressionStream('gzip'):new DecompressionStream('gzip')).getReader();
  const chunks:Uint8Array[]=[];
  let length=0;
  while(true){
    const {done,value}=await reader.read();
    if(done)break;
    length+=value.byteLength;
    if(length>2_000_000){
      await reader.cancel();
      throw Error('Layout exceeds the 2 MB limit.');
    }
    chunks.push(value);
  }
  const bytes=new Uint8Array(length);
  let offset=0;
  for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length}
  return bytes;
}
export async function shareLayout({board,name,revision}:Saved){
  const blob=new Blob([JSON.stringify({format:'talos-foundry/1',board,name,revision})]);
  if(blob.size>2_000_000)throw Error('Layout exceeds the 2 MB limit.');
  const bytes=await transform(blob,true);
  if(bytes.length>90000)throw Error('This layout is too large for a link. Export JSON instead.');
  let binary='';
  for(const b of bytes)binary+=String.fromCharCode(b);
  return prefix+btoa(binary).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
}
export async function parseShare(input:string){
  if(!input.startsWith(prefix)||input.length>120030)throw Error('Paste a Talos layout link. Use Game codes for Endfield codes.');
  const bytes=Uint8Array.from(atob(input.slice(prefix.length).replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
  return new TextDecoder('utf-8',{fatal:true}).decode(await transform(new Blob([bytes]),false));
}
