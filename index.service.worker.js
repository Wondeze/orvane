// Mode hors connexion et mises a jour. A chaque lancement, versions.json (tout petit) dit si un fichier a change :
// seuls les fichiers nouveaux sont telecharges, les autres viennent du telephone. Sans reseau, tout vient du telephone.
const CACHE = 'orvane-2';
const BASE = self.registration.scope;
const LISTE = BASE + 'versions.json';
let versions = null;

async function lireVersions() {
	const cache = await caches.open(CACHE);
	const stop = new AbortController();
	const minuteur = setTimeout(() => stop.abort(), 4000);
	try {
		const r = await fetch(LISTE + '?t=' + Date.now(), { cache: 'no-store', signal: stop.signal });
		if (!r.ok) throw new Error(r.status);
		const v = await r.clone().json();
		await cache.put(LISTE, r);
		return v;
	} catch (e) {
		const r = await cache.match(LISTE);
		return r ? r.json() : {};
	} finally {
		clearTimeout(minuteur);
	}
}

const cle = (nom, h) => BASE + nom + '?h=' + h;

async function ranger(cache, nom, h, reponse) {
	await cache.put(cle(nom, h), reponse);
	for (const k of await cache.keys()) {
		if (k.url.startsWith(BASE + nom + '?h=') && k.url !== cle(nom, h)) await cache.delete(k);
	}
}

async function empreinte(tampon) {
	const d = new Uint8Array(await crypto.subtle.digest('SHA-256', tampon));
	return Array.from(d, (x) => x.toString(16).padStart(2, '0')).join('').slice(0, 16);
}

// Premiere visite : garde ce que la page vient de charger, apres verification, pour jouer hors connexion.
async function toutGarder() {
	const cache = await caches.open(CACHE);
	const v = await lireVersions();
	await Promise.all(Object.entries(v).map(async ([nom, h]) => {
		if (await cache.match(cle(nom, h))) return;
		let r = await fetch(BASE + nom);
		if (!r.ok || await empreinte(await r.clone().arrayBuffer()) !== h) r = await fetch(cle(nom, h), { cache: 'no-store' });
		if (r.ok) await ranger(cache, nom, h, r);
	}));
}

self.addEventListener('install', (e) => {
	self.skipWaiting();
	e.waitUntil(toutGarder().catch(() => {}));
});

self.addEventListener('activate', (e) => {
	e.waitUntil(caches.keys().then((l) => Promise.all(l.filter((k) => k.startsWith('orvane-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

async function servir(e, nom) {
	if (e.request.mode === 'navigate' || !versions) versions = lireVersions();
	const h = (await versions)[nom];
	if (!h) return fetch(e.request);
	const cache = await caches.open(CACHE);
	const garde = await cache.match(cle(nom, h));
	if (garde) return garde;
	try {
		const r = await fetch(cle(nom, h), { cache: 'no-store' });
		if (!r.ok) throw new Error(r.status);
		e.waitUntil(ranger(cache, nom, h, r.clone()));
		return r;
	} catch (err) {
		const ancien = (await cache.keys()).find((k) => k.url.startsWith(BASE + nom + '?h='));
		if (ancien) return cache.match(ancien);
		return (nom === 'index.html' && await cache.match(cle('index.offline.html', (await versions)['index.offline.html']))) || Response.error();
	}
}

self.addEventListener('fetch', (e) => {
	const url = e.request.url.split(/[?#]/)[0];
	if (e.request.method !== 'GET' || !url.startsWith(BASE)) return;
	e.respondWith(servir(e, url.slice(BASE.length) || 'index.html'));
});
