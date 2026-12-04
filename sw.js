const CACHE='daypilot-shell-v2-4-workspace-1';
const CORE=['./','index.php','assets/app.js?v=2.4.0','assets/styles.css?v=2.4.0','assets/connections.js?v=2.4.0','assets/control-center.css?v=2.4.0','manifest.webmanifest','assets/icon.svg','assets/icon-192.png','assets/icon-512.png'];

self.addEventListener('install',event=>{
  event.waitUntil(caches.open(CACHE).then(c=>c.addAll(CORE)).then(()=>self.skipWaiting()));
});
self.addEventListener('activate',event=>{
  event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()));
});
self.addEventListener('fetch',event=>{
  const req=event.request;
  if(req.method!=='GET') return;
  const url=new URL(req.url);
  if(url.pathname.endsWith('/api.php') || url.pathname.endsWith('/boot.php') || url.pathname.endsWith('/tracker_ingest.php') || url.pathname.endsWith('/workspace.php') || url.pathname.endsWith('/health')) return;
  event.respondWith(
    caches.match(req).then(cached=>cached||fetch(req).then(res=>{
      if(res.ok&&url.origin===location.origin){
        const clone=res.clone();
        caches.open(CACHE).then(c=>c.put(req,clone));
      }
      return res;
    }).catch(()=>caches.match('index.php')||caches.match('./')))
  );
});
self.addEventListener('push',event=>{
  let data={title:'DayPilot',body:'You have a reminder.',url:'/'};
  try{data=event.data?.json()||data;}catch{}
  event.waitUntil(self.registration.showNotification(data.title,{body:data.body,icon:'/assets/icon.svg',badge:'/assets/icon.svg',data:{url:data.url||'/'},tag:'daypilot-reminder'}));
});
self.addEventListener('notificationclick',event=>{
  event.notification.close();
  const url=event.notification.data?.url||'/';
  event.waitUntil(clients.matchAll({type:'window',includeUncontrolled:true}).then(list=>{
    for(const client of list){if('focus' in client){client.navigate(url);return client.focus();}}
    return clients.openWindow(url);
  }));
});
