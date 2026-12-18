/** Ember Remote Play API v1. No account state or WebSocket URL leaks into the game. */
export type ModuleEvent={type:string;config?:{keys:Record<string,string>;pads:Record<string,number>;axes:Record<string,number>;padIndex:number};peerId?:string;from?:string;playerNumber?:number;data?:any;rtcConfiguration?:RTCConfiguration;reason?:string;open?:boolean;text?:string;name?:string};
export type RemoteDisplayPolicy={mode:'fixed'|'adaptive';scaling?:'integer'|'fit';pixelated?:boolean};
export type RemoteDescriptor={version:1;id:string;title:string;controls:{id:string;label:string;binding?:string}[];layout?:'buttons'|'classic'|'dual-stick';chat?:boolean;inputSettings?:boolean;display?:RemoteDisplayPolicy};
export function connectEmberModule(timeoutMs=8000){
 if(window.parent===window)return Promise.reject(Error('Open this game as an Ember module'));
 return new Promise<ReturnType<typeof session>>((resolve,reject)=>{
  const nonce=Array.from(crypto.getRandomValues(new Uint32Array(4)),v=>v.toString(16)).join('');
  // An iframe's own service-worker reload can replace referrer with its own URL.
  const target=(()=>{try{const ancestor=location.ancestorOrigins?.[0];if(ancestor)return new URL(ancestor).origin;const origin=new URL(document.referrer).origin;return origin===location.origin?'*':origin;}catch{return '*';}})();
  const announce=()=>window.parent.postMessage({scope:'ember.remote-play',version:1,type:'ready',nonce},target);
  const timer=setTimeout(()=>{cleanup();reject(Error('Ember remote-play API is unavailable'));},timeoutMs),retry=setInterval(announce,250);
  function cleanup(){clearTimeout(timer);clearInterval(retry);window.removeEventListener('message',receive);}
  function receive(event:MessageEvent){if(event.source!==window.parent||target!=='*'&&event.origin!==target||event.data?.scope!=='ember.remote-play'||event.data?.version!==1||event.data?.type!=='connected'||event.data.nonce!==nonce||!event.ports[0])return;cleanup();resolve(session(event.ports[0]));}
  window.addEventListener('message',receive);announce();
 });
}
function session(port:MessagePort){
 let serial=0,closed=false;const pending=new Map<string,{resolve:(v:any)=>void;reject:(e:Error)=>void;timer:ReturnType<typeof setTimeout>}>(),listeners=new Set<(event:ModuleEvent)=>void>();
 port.onmessage=({data:m})=>{if(m.type==='response'){const job=pending.get(m.id);if(job){clearTimeout(job.timer);pending.delete(m.id);if(m.error)job.reject(Error(m.error));else job.resolve(m.value);}}else if(m.type==='event')for(const fn of listeners)fn(m.event);};port.start();
 function request(method:string,params?:unknown):Promise<any>{if(closed)return Promise.reject(Error('Module disconnected'));return new Promise((resolve,reject)=>{const id=String(++serial),timer=setTimeout(()=>{pending.delete(id);reject(Error('Ember request timed out'));},method==='open'?20000:12000);pending.set(id,{resolve,reject,timer});port.postMessage({id,method,params});});}
 return {request,chat:{open:()=>request('chat:open'),publish:(message:{from:number;text:string;timestamp:string;name?:string})=>request('chat:publish',{message})},onEvent(fn:(event:ModuleEvent)=>void){listeners.add(fn);return ()=>listeners.delete(fn);},send(to:string,data:unknown){if(closed)return false;port.postMessage({id:'send-'+(++serial),method:'send',params:{to,data}});return true;},dispose(){if(closed)return;port.postMessage({id:'close-'+(++serial),method:'close'});closed=true;port.close();for(const job of pending.values()){clearTimeout(job.timer);job.reject(Error('Module disconnected'));}pending.clear();listeners.clear();}};
}
