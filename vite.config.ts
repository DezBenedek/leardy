import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import { SvelteKitPWA } from '@vite-pwa/sveltekit';
import { defineConfig, type Plugin } from 'vite';
import { pwaManifest } from './src/lib/app/pwa-manifest';

const PHONEME_MIME: Record<string, string> = {
	'.js': 'application/javascript',
	'.mjs': 'application/javascript',
	'.wasm': 'application/wasm',
	'.onnx': 'application/octet-stream',
	'.bin': 'application/octet-stream',
	'.f32': 'application/octet-stream',
	'.gz': 'application/octet-stream',
	'.json': 'application/json'
};

const PHONEME_ASSETS_DIR = resolve(__dirname, '../project_phoneme/web/assets/phoneme-assets');

/** A linkelt project_phoneme assetek lokális kiszolgálása a static/ és a PWA precache terhelése nélkül. */
function servePhonemeAssets(): Plugin {
	const middleware = (
		req: import('node:http').IncomingMessage,
		res: import('node:http').ServerResponse,
		next: () => void
	) => {
		const urlPath = (req.url ?? '').split('?')[0];
		if (!urlPath.startsWith('/phoneme-assets/')) return next();
		const rel = urlPath.slice('/phoneme-assets/'.length);
		const full = resolve(join(PHONEME_ASSETS_DIR, rel));
		if (!full.startsWith(PHONEME_ASSETS_DIR) || !existsSync(full) || !statSync(full).isFile()) {
			res.statusCode = 404;
			res.end('Not found');
			return;
		}
		const st = statSync(full);
		res.setHeader('Content-Type', PHONEME_MIME[extname(full)] ?? 'application/octet-stream');
		res.setHeader('Content-Length', st.size);
		res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
		createReadStream(full).pipe(res);
	};

	return {
		name: 'serve-phoneme-assets',
		configureServer(server) {
			server.middlewares.use(middleware);
		},
		configurePreviewServer(server) {
			server.middlewares.use(middleware);
		}
	};
}

export default defineConfig({
	server: {
		host: true,
		allowedHosts: true
	},
	define: {
		__APP_BUILD_TIME__: JSON.stringify(new Date().toISOString())
	},
	worker: {
		format: 'es'
	},
	optimizeDeps: {
		exclude: ['phoneme-engine']
	},
	plugins: [
		tailwindcss(),
		sveltekit(),
		servePhonemeAssets(),
		SvelteKitPWA({
			injectRegister: false,
			srcDir: 'src',
			mode: 'production',
			strategies: 'injectManifest',
			filename: 'service-worker.ts',
			registerType: 'autoUpdate',
			injectManifest: {
				globPatterns: ['client/**/*.{js,css,ico,png,svg,webp,woff,woff2}', 'client/icons/*.png', 'prerendered/pages/tanulas.html'],
				// Személyes adat nélküli Tanulás-alkalmazásváz az offline induláshoz.
			},
			manifest: pwaManifest(false),
			devOptions: {
				enabled: false
			}
		})
	]
});
