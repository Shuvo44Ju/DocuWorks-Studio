const CACHE_NAME='docuworks-studio-v44-cache-coverage';
// Every page reachable from the home screen, plus the shared assets each page
// loads. project360.html and price-reduction.html were missing here, so opening
// them offline or on a flaky connection fell back to the browser error page.
const CORE=['./','./index.html','./scan.html','./cs.html','./ink-saver.html','./project360.html','./price-reduction.html','./projectflow.html','./tsd-comparison.html','./style.css','./app.js','./theme.js','./manifest.json','./icon.svg','./scanner-pro.css','./scanner-pro.js','./projectflow.css','./projectflow.js','./ai-assistant.js','./agent-tools.js',];
self.addEventListener('install',event=>{event.waitUntil((async()=>{const cache=await caches.open(CACHE_NAME);await Promise.all(CORE.map(async path=>{try{const response=await fetch(path,{cache:'no-store'});if(response.ok)await cache.put(path,response)}catch(e){console.warn('DocuWorks cache skipped:',path,e)}}));await self.skipWaiting()})())});
self.addEventListener('activate',event=>{event.waitUntil((async()=>{const keys=await caches.keys();await Promise.all(keys.filter(k=>(k.startsWith('ink-saver-paperscan-')||k.startsWith('docuworks-studio-v'))&&k!==CACHE_NAME).map(k=>caches.delete(k)));await self.clients.claim()})())});
self.addEventListener('fetch',event=>{
 const req=event.request;if(req.method!=='GET')return;
 const url=new URL(req.url);
 if(url.origin!==self.location.origin)return;
 // Always fetch the current URS → CS Maker page instead of serving an older cached converter.
 if(url.pathname.endsWith('/cs.html')||url.pathname.endsWith('/CS.xlsx')){
   event.respondWith(fetch(req,{cache:'no-store'}));
   return;
 }
 // Network-first for site files so GitHub Pages updates appear instead of stale cached HTML/JS/CSS.
 event.respondWith((async()=>{
   try{
     const fresh=await fetch(req,{cache:'no-store'});
     if(fresh&&fresh.ok){const cache=await caches.open(CACHE_NAME);cache.put(req,fresh.clone())}
     return fresh;
   }catch(e){
     const cached=await caches.match(req);
     if(cached)return cached;
     if(req.mode==='navigate')return caches.match('./index.html');
     throw e;
   }
 })());
});
