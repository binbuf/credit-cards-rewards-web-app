import { createServer, type Server } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const MIME_TYPES: Record<string, string> = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'application/javascript; charset=utf-8',
	'.mjs': 'application/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.webmanifest': 'application/manifest+json; charset=utf-8',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.ico': 'image/x-icon',
	'.woff': 'font/woff',
	'.woff2': 'font/woff2',
	'.txt': 'text/plain; charset=utf-8'
};

const COMPRESSIBLE_EXTS = new Set([
	'.html',
	'.js',
	'.mjs',
	'.css',
	'.json',
	'.webmanifest',
	'.svg',
	'.txt'
]);

const IMMUTABLE_DATA_RE = /^\/data\/(?:catalog|search-index|gazetteer-us)\.[a-f0-9]{12}\.json$/;

function resolveStaticFile(
	buildDir: string,
	pathname: string
): { filePath: string; status: number } | null {
	const decoded = decodeURIComponent(pathname.split('?')[0] ?? '/');
	const normalized = normalize(decoded).replace(/^(\.\.(\/|\\|$))+/, '');
	const rel = normalized.replace(/^[/\\]+/, '');

	const candidates: string[] = [];
	if (rel === '') {
		candidates.push(join(buildDir, 'index.html'));
	} else {
		candidates.push(join(buildDir, rel));
		candidates.push(join(buildDir, rel, 'index.html'));
		if (!extname(rel)) {
			candidates.push(join(buildDir, `${rel}.html`));
		}
	}

	for (const candidate of candidates) {
		if (candidate.startsWith(buildDir) && existsSync(candidate) && statSync(candidate).isFile()) {
			return { filePath: candidate, status: 200 };
		}
	}

	const fallback = join(buildDir, '404.html');
	if (existsSync(fallback)) {
		return { filePath: fallback, status: 404 };
	}
	return null;
}

export function createStaticBuildServer(buildDir = resolve(process.cwd(), 'build')): Server {
	return createServer((req, res) => {
		const urlPath = req.url ?? '/';
		const pathname = urlPath.split('?')[0] ?? '/';
		const match = resolveStaticFile(buildDir, pathname);
		if (!match) {
			res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
			res.end('Not found');
			return;
		}

		const ext = extname(match.filePath).toLowerCase();
		const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
		const headers: Record<string, string> = {
			'content-type': contentType
		};

		if (pathname === '/service-worker.js' || pathname === '/data/manifest.json') {
			headers['cache-control'] = 'no-cache';
		} else if (pathname.startsWith('/_app/immutable/') || IMMUTABLE_DATA_RE.test(pathname)) {
			headers['cache-control'] = 'public, max-age=31536000, immutable';
		} else {
			// Match GitHub Pages CDN default 10-minute cache lifetime
			headers['cache-control'] = 'public, max-age=600';
		}

		const rawBody = readFileSync(match.filePath);
		const acceptEncoding = String(req.headers['accept-encoding'] ?? '');
		if (COMPRESSIBLE_EXTS.has(ext) && acceptEncoding.includes('gzip') && rawBody.byteLength >= 512) {
			const gzipped = gzipSync(rawBody, { level: 6 });
			headers['content-encoding'] = 'gzip';
			headers['vary'] = 'Accept-Encoding';
			headers['content-length'] = String(gzipped.byteLength);
			res.writeHead(match.status, headers);
			res.end(gzipped);
			return;
		}

		headers['content-length'] = String(rawBody.byteLength);
		res.writeHead(match.status, headers);
		res.end(rawBody);
	});
}

const isMain =
	process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isMain) {
	const host = process.env.HOST ?? '127.0.0.1';
	const port = Number(process.env.PORT ?? '4173');
	const server = createStaticBuildServer();
	server.listen(port, host, () => {
		console.log(`Serving static build/ at http://${host}:${port}`);
	});
}
