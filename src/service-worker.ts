/// <reference types="@sveltejs/kit" />
/// <reference lib="webworker" />

import { base, build, files, prerendered, version } from '$service-worker';
import {
	datasetCacheName,
	fetchAndCommitAtomicDataset,
	normalizeBasePath,
	readActiveCachedManifest
} from '$lib/offline/atomic-dataset.js';

const sw = self as unknown as ServiceWorkerGlobalScope;
const SHELL_CACHE = `cardwise-shell-${version}`;
const normalizedBase = normalizeBasePath(base);

/**
 * Explicitly exclude optional Layer 3 state packs (/packs/*) from automatic precaching.
 * Core dataset artifacts (/data/*) are cached atomically as a verified triad via
 * fetchAndCommitAtomicDataset rather than individually in SHELL_CACHE.
 */
const coreStaticFiles = files.filter(
	(file) =>
		!file.startsWith(`${normalizedBase}/packs/`) &&
		!file.startsWith(`${normalizedBase}/data/`)
);

const precacheAssets = Array.from(new Set([...build, ...prerendered, ...coreStaticFiles]));

sw.addEventListener('install', (event: ExtendableEvent) => {
	event.waitUntil(
		(async () => {
			const shellCache = await caches.open(SHELL_CACHE);
			await shellCache.addAll(precacheAssets);

			// Also precache the static SPA fallback 404.html when present in production builds
			try {
				const fallbackUrl = `${normalizedBase}/404.html`;
				const res = await fetch(fallbackUrl);
				if (res.ok) {
					await shellCache.put(fallbackUrl, res);
				}
			} catch {
				// Ignore in dev mode where 404.html may not exist
			}

			// Warm & verify the initial compatible core dataset triad atomically
			await fetchAndCommitAtomicDataset(normalizedBase, { force: false });

			await sw.skipWaiting();
		})()
	);
});

sw.addEventListener('activate', (event: ExtendableEvent) => {
	event.waitUntil(
		(async () => {
			const keys = await caches.keys();
			await Promise.all(
				keys
					.filter((key) => key.startsWith('cardwise-shell-') && key !== SHELL_CACHE)
					.map((key) => caches.delete(key))
			);
			await sw.clients.claim();
		})()
	);
});

sw.addEventListener('message', (event: ExtendableMessageEvent) => {
	const data = event.data as { type?: string; force?: boolean } | undefined;
	if (data?.type === 'CHECK_DATASET_UPDATE') {
		event.waitUntil(
			(async () => {
				const result = await fetchAndCommitAtomicDataset(normalizedBase, {
					force: Boolean(data.force)
				});
				const port = event.ports[0];
				if (port) {
					port.postMessage({
						status: result.status,
						...(result.status === 'failed'
							? { error: result.error, preservedVersion: result.preservedVersion }
							: { version: result.version })
					});
				}
			})()
		);
	}
});

async function matchPrecachedNavigation(pathname: string): Promise<Response | undefined> {
	const shellCache = await caches.open(SHELL_CACHE);
	const candidates = [
		pathname,
		pathname.endsWith('/') && pathname.length > 1 ? pathname.slice(0, -1) : `${pathname}/`,
		`${normalizedBase}/`,
		`${normalizedBase}/404.html`
	];

	for (const candidate of candidates) {
		const hit = await shellCache.match(candidate);
		if (hit) return hit;
	}
	return undefined;
}

async function handleDataRequest(request: Request, url: URL): Promise<Response> {
	// Explicit update checks use cache: 'no-store' and must hit the network so
	// atomic update verification can observe real server responses and failures.
	if (request.cache === 'no-store') {
		return fetch(request);
	}

	const activeManifest = await readActiveCachedManifest();
	if (activeManifest) {
		const activeCache = await caches.open(datasetCacheName(activeManifest.datasetVersion));
		const cached = await activeCache.match(url.pathname);
		if (cached) return cached;
	}

	return fetch(request);
}

sw.addEventListener('fetch', (event: FetchEvent) => {
	const { request } = event;
	if (request.method !== 'GET') return;

	const url = new URL(request.url);
	if (url.origin !== sw.location.origin) return;

	// Optional Layer 3 state packs are NEVER auto-precached or implicitly cached by SW fetch
	if (url.pathname.startsWith(`${normalizedBase}/packs/`)) {
		return;
	}

	// Core versioned dataset artifacts (/data/*)
	if (url.pathname.startsWith(`${normalizedBase}/data/`)) {
		// Explicit update checks use cache: 'no-store' and bypass the SW cache cleanly
		if (request.cache === 'no-store') return;
		event.respondWith(handleDataRequest(request, url));
		return;
	}

	// Navigation requests: network with immediate precache fallback for offline startup
	if (request.mode === 'navigate') {
		event.respondWith(
			(async () => {
				try {
					const networkRes = await fetch(request);
					if (networkRes.ok) return networkRes;
				} catch {
					// Offline: serve precached navigation HTML
				}
				const cachedNav = await matchPrecachedNavigation(url.pathname);
				if (cachedNav) return cachedNav;
				return new Response('Offline — page not cached.', {
					status: 503,
					headers: { 'content-type': 'text/plain; charset=utf-8' }
				});
			})()
		);
		return;
	}

	// App shell & immutable build assets: cache-first from SHELL_CACHE
	event.respondWith(
		(async () => {
			const shellCache = await caches.open(SHELL_CACHE);
			const cached = await shellCache.match(request);
			if (cached) return cached;
			const networkRes = await fetch(request);
			return networkRes;
		})()
	);
});
