import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';

const BUILD_DIR = resolve(process.cwd(), 'build');
const HOST = process.env.HOST ?? '127.0.0.1';
const PORT = Number(process.env.PORT ?? '4173');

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

function resolveStaticFile(pathname: string): { filePath: string; status: number } | null {
	const decoded = decodeURIComponent(pathname.split('?')[0] ?? '/');
	const normalized = normalize(decoded).replace(/^(\.\.(\/|\\|$))+/, '');
	const rel = normalized.replace(/^[/\\]+/, '');

	const candidates: string[] = [];
	if (rel === '') {
		candidates.push(join(BUILD_DIR, 'index.html'));
	} else {
		candidates.push(join(BUILD_DIR, rel));
		candidates.push(join(BUILD_DIR, rel, 'index.html'));
		if (!extname(rel)) {
			candidates.push(join(BUILD_DIR, `${rel}.html`));
		}
	}

	for (const candidate of candidates) {
		if (candidate.startsWith(BUILD_DIR) && existsSync(candidate) && statSync(candidate).isFile()) {
			return { filePath: candidate, status: 200 };
		}
	}

	const fallback = join(BUILD_DIR, '404.html');
	if (existsSync(fallback)) {
		return { filePath: fallback, status: 404 };
	}
	return null;
}

const server = createServer((req, res) => {
	const urlPath = req.url ?? '/';
	const match = resolveStaticFile(urlPath);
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
	if (urlPath === '/service-worker.js' || urlPath.startsWith('/data/manifest.json')) {
		headers['cache-control'] = 'no-cache';
	}

	const body = readFileSync(match.filePath);
	res.writeHead(match.status, headers);
	res.end(body);
});

server.listen(PORT, HOST, () => {
	console.log(`Serving static build/ at http://${HOST}:${PORT}`);
});
