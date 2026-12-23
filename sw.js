// GigioWetter: haelt die App im Zwischenspeicher, damit sie sofort und auch ohne Netz startet.
// Die Seite kommt sofort aus dem Speicher und wird im Hintergrund aufgefrischt. Ob es eine neue Version gibt,
// prueft die Seite selbst ueber version.json und laedt dann mit ?v= neu: diese Anfrage geht immer zuerst ins Netz.
// Skripte mit ?v= aendern sich nie, sie kommen direkt aus dem Speicher. Katzenbilder ebenso.
// Wichtig: Seite und Skripte liegen immer als zusammengehoeriges Paar im Speicher, sonst startet die App ohne Netz nicht.
const C = "gigiowetter-3";
const BASIS = new URL("./", self.location).href;
self.addEventListener("install", e => {
  self.skipWaiting();
  e.waitUntil(caches.open(C).then(c => Promise.all([c.addAll(["manifest.webmanifest", "icon-180.png"]),
    fetch(BASIS, { cache: "no-cache" }).then(r => seiteAblegen(c, r))])).catch(() => {}));
});
// Nur eigene Speicher aufraeumen: unter derselben Adresse liegen auch andere Apps
self.addEventListener("activate", e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n !== C && n.startsWith("gigiowetter")).map(n => caches.delete(n)))).then(() => self.clients.claim())));

// Eine neue Seite erst ablegen, wenn auch ihre Skripte da sind. Klappt eines nicht, bleibt die bisherige Fassung vollstaendig stehen.
async function seiteAblegen(c, r) {
  if (!r.ok) return;
  const js = [...(await r.clone().text()).matchAll(/"([\w.-]+\.js\?v=\d+)"/g)].map(m => new URL(m[1], BASIS).href);
  for (const u of js) if (!await c.match(u)) { const s = await fetch(u); if (!s.ok) return; await c.put(u, s); }
  await c.put(BASIS, r);
  for (const k of await c.keys()) if (/\.js\?v=/.test(k.url) && !js.includes(k.url)) await c.delete(k);      // Skripte frueherer Fassungen
}
const merke = (c, key, r) => { if (r && r.ok) c.put(key, r.clone()); return r; };
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || u.pathname.endsWith("version.json") || u.pathname.endsWith("sw.js")) return;
  const seite = e.request.mode === "navigate" || u.href.split("?")[0] === BASIS || u.pathname.endsWith("/index.html");
  let fertig; e.waitUntil(new Promise(r => { fertig = r; }));               // Auffrischen im Hintergrund darf zu Ende laufen
  if (seite) {
    e.respondWith(caches.open(C).then(async c => {
      const alt = await c.match(BASIS);
      const netz = fetch(u.href, { cache: "no-cache", credentials: "same-origin" });    // Navigationsanfragen lassen sich nicht mit Optionen weitergeben
      fertig(netz.then(r => seiteAblegen(c, r.clone())).catch(() => {}));
      if (u.searchParams.has("v") || !alt) return netz.then(r => r.ok || !alt ? r : alt).catch(() => alt);   // neue Version angefordert: frisch aus dem Netz, bei Fehlerantwort die gespeicherte
      return alt;                                                             // sonst sofort aus dem Speicher, im Hintergrund auffrischen
    }).catch(() => { fertig(); return fetch(e.request); }));
    return;
  }
  if (u.pathname.includes("/foto/") || u.searchParams.has("v")) {           // unveraenderlich: einmal laden, dann nur noch aus dem Speicher
    fertig();
    e.respondWith(caches.open(C).then(async c => {
      const alt = await c.match(e.request); if (alt) return alt;
      return merke(c, e.request, await fetch(e.request));
    }).catch(() => { fertig(); return fetch(e.request); }));
    return;
  }
  e.respondWith(caches.open(C).then(async c => {                            // Rest (Symbol, Schrift, Manifest): Speicher zuerst, im Hintergrund auffrischen
    const key = u.origin + u.pathname, alt = await c.match(key);
    const netz = fetch(e.request).then(r => merke(c, key, r));
    fertig(netz.catch(() => {}));
    return alt || netz;
  }).catch(() => { fertig(); return fetch(e.request); }));
});
