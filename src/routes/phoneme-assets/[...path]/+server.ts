import { error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

/* A fonéma modellek a Leardy repó models mappájából, GitHub raw címről töltődnek.
   A raw a .mjs és .wasm fájlokat text/plain vagy octet-stream típussal adja ki,
   amit a böngésző modulbetöltésnél elutasít, ezért ez az útvonal helyes MIME-típussal,
   azonos származásként szolgálja ki ugyanazokat a fájlokat. */
const RAW_BASE = 'https://raw.githubusercontent.com/DezBenedek/leardy/main/models';

const MIME_TYPES: Record<string, string> = {
	'.mjs': 'text/javascript',
	'.js': 'text/javascript',
	'.wasm': 'application/wasm',
	'.json': 'application/json',
	'.gz': 'application/gzip',
	'.tsv': 'text/plain',
	'.txt': 'text/plain',
	'.onnx': 'application/octet-stream',
	'.bin': 'application/octet-stream',
	'.f32': 'application/octet-stream'
};

export const GET: RequestHandler = async ({ params }) => {
	const parts = (params.path ?? '').split('/').filter(Boolean);
	if (parts.length === 0 || parts.some((p) => p === '.' || p === '..')) {
		error(400, 'Érvénytelen asset elérési út.');
	}
	const ext = parts[parts.length - 1].match(/\.[^.]+$/)?.[0] ?? '';
	const contentType = MIME_TYPES[ext];
	if (!contentType) {
		error(404, 'Ismeretlen asset típus.');
	}

	const upstream = await fetch(`${RAW_BASE}/${parts.map(encodeURIComponent).join('/')}`);
	if (!upstream.ok) {
		error(upstream.status === 404 ? 404 : 502, 'A fonéma modell nem érhető el.');
	}

	const headers: Record<string, string> = {
		'content-type': contentType,
		'cache-control': 'public, max-age=3600, stale-while-revalidate=86400'
	};
	const length = upstream.headers.get('content-length');
	if (length) headers['content-length'] = length;

	return new Response(upstream.body, { headers });
};
