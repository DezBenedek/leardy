import { redirect, type RequestHandler } from '@sveltejs/kit';
import { env as privateEnv } from '$env/dynamic/private';
import {
	buildGoogleAuthUrl,
	getGoogleEnv,
	googleRedirectUri,
	privateIpNipOrigin,
	randomState,
	type GoogleEnv
} from '$lib/server/auth/google-auth';

const STATE_COOKIE = 'leardy_oauth_state';

/* Belépés indítása: átirányítás a Google beleegyező képernyőre.
   A state CSRF token httpOnly sütiben, 10 percre. */
export const GET: RequestHandler = async (event) => {
	// Élesben platform env (wrangler secret), helyi vite devben .env fájl.
	const env = {
		...((privateEnv ?? {}) as GoogleEnv),
		...((event.platform?.env ?? {}) as GoogleEnv)
	};
	const creds = getGoogleEnv(env);
	if (!creds) {
		throw redirect(303, '/?auth_error=config');
	}
	// Privát IP-s megnyitásnál előbb átirányítunk a nip.io-s hosztnévre, hogy a
	// state-süti és a teljes folyamat már azon a hoszton fusson (lásd google-auth.ts).
	const nipOrigin = privateIpNipOrigin(event.url.origin);
	if (nipOrigin) {
		throw redirect(303, `${nipOrigin}/api/auth/google`);
	}
	const redirectUri = googleRedirectUri(event.url.origin);
	const state = randomState();
	event.cookies.set(STATE_COOKIE, state, {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		secure: event.url.protocol === 'https:',
		maxAge: 600
	});
	throw redirect(303, buildGoogleAuthUrl({ clientId: creds.clientId, redirectUri, state }));
};
