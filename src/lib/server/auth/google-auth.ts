/* Google OAuth segéd: csak engedélyezett iskolai fiók engedett.
   Authorization code flow server oldalon, Cloudflare Workers-kompatibilis fetch-csel.
   A domain szűrés itt szerver oldalon történik (email utótag + email_verified, ez a mérvadó).
   Több iskola miatt a Google beleegyező képernyőn nincs hd szűkítés. */

export const ALLOWED_DOMAIN = 'szentangela.hu';
export const ALLOWED_DOMAINS: readonly string[] = [
	'szentangela.hu',
	'frankaegom.hu',
	'ferencesgimnazium.hu',
	'egyetemi.com'
];

/** Domainből iskola azonosító. A Szent Angéla a régi, domain alakú azonosítót
    tartja meg a meglévő fiókok miatt, az új iskolák rövid azonosítót kapnak. */
const SCHOOL_ID_BY_DOMAIN: Record<string, string> = {
	'szentangela.hu': 'szentangela.hu',
	'frankaegom.hu': 'frankaegom',
	'ferencesgimnazium.hu': 'ferencesgimnazium',
	'egyetemi.com': 'egyetemi'
};

/** E-mail domain kinyerése (kisbetűsítve). */
function domainFromEmail(email: string): string {
	const clean = email.trim().toLowerCase();
	const at = clean.lastIndexOf('@');
	if (at < 0) return '';
	return clean.slice(at + 1);
}

/** Iskola azonosító az e-mail domainből. Ismeretlen domainre üres. */
export function schoolIdFromEmail(email: string): string {
	return SCHOOL_ID_BY_DOMAIN[domainFromEmail(email)] ?? '';
}

export interface GoogleEnv {
	GOOGLE_CLIENT_ID?: string;
	GOOGLE_CLIENT_SECRET?: string;
}

export interface GoogleProfile {
	sub: string;
	email: string;
	email_verified: boolean;
	name: string;
	given_name?: string;
	family_name?: string;
	picture?: string;
	hd?: string;
}

export function getGoogleEnv(env: GoogleEnv | undefined | null): {
	clientId: string;
	clientSecret: string;
} | null {
	const clientId = env?.GOOGLE_CLIENT_ID?.trim();
	const clientSecret = env?.GOOGLE_CLIENT_SECRET?.trim();
	if (!clientId || !clientSecret) return null;
	return { clientId, clientSecret };
}

export function isAllowedEmail(email: string): boolean {
	return schoolIdFromEmail(email) !== '';
}

/* Szerepkör az e-mail cím alapján:
   Franka, Ferences és Egyetemi: név alapú címek (vezetek.utonev), ezért ott mindenki
   diák alapból, a tanárokat később kézzel kell kiemelni.
   Szent Angéla: csak számokból álló helyi rész (pl. 72000000000) diák,
   minden más (pl. hangositas, kt) tanár. */
const ALL_STUDENT_DOMAINS: readonly string[] = ['frankaegom.hu', 'ferencesgimnazium.hu', 'egyetemi.com'];

export function isStudentEmail(email: string): boolean {
	const clean = email.trim().toLowerCase();
	const at = clean.lastIndexOf('@');
	if (at <= 0) return false;
	if ((ALL_STUDENT_DOMAINS as readonly string[]).includes(clean.slice(at + 1))) return true;
	const local = clean.slice(0, at);
	return local.length > 0 && /^\d+$/.test(local);
}

/* Automatikus szerepkör: számos cím diák, egyéb tanár. */
export function roleFromEmail(email: string): 'student' | 'teacher' {
	return isStudentEmail(email) ? 'student' : 'teacher';
}

export function buildGoogleAuthUrl(opts: {
	clientId: string;
	redirectUri: string;
	state: string;
}): string {
	const params = new URLSearchParams({
		client_id: opts.clientId,
		redirect_uri: opts.redirectUri,
		response_type: 'code',
		scope: 'openid email profile',
		state: opts.state,
		prompt: 'select_account',
		access_type: 'online'
	});
	return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

const PRIVATE_IPV4 =
	/^(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})$/;

/** Igaz, ha a hoszt nyers privát IP-cím (pl. 192.168.1.100). */
export function isPrivateIpv4Host(hostname: string): boolean {
	return PRIVATE_IPV4.test(hostname);
}

/**
 * Privát IP-s, http-s eredetből a <ip>.nip.io-s megfelelő eredet, különben null.
 * A Google a nyers privát IP-s redirect_uri-t „device_id and device_name are
 * required for private IP” hibával elutasítja; a nip.io hosztnév ugyanarra a
 * címre oldódik fel, de a Google rendes hosztnévként kezeli.
 */
export function privateIpNipOrigin(origin: string): string | null {
	const url = new URL(origin);
	if (url.protocol !== 'http:' || !isPrivateIpv4Host(url.hostname)) return null;
	url.hostname = `${url.hostname}.nip.io`;
	return url.origin;
}

/** A Google callback URL címe az eredetből (privát IP esetén a nip.io-s változat, hogy a token csere egyezzen). */
export function googleRedirectUri(origin: string): string {
	return new URL('/api/auth/google/callback', privateIpNipOrigin(origin) ?? origin).toString();
}

export function randomState(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(24));
	return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

interface TokenResponse {
	access_token?: string;
	id_token?: string;
	token_type?: string;
	expires_in?: number;
	error?: string;
	error_description?: string;
}

/* Kódcsere access tokenre. Hibánál dob. */
export async function exchangeCodeForTokens(opts: {
	code: string;
	clientId: string;
	clientSecret: string;
	redirectUri: string;
}): Promise<string> {
	const res = await fetch('https://oauth2.googleapis.com/token', {
		method: 'POST',
		headers: { 'content-type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams({
			code: opts.code,
			client_id: opts.clientId,
			client_secret: opts.clientSecret,
			redirect_uri: opts.redirectUri,
			grant_type: 'authorization_code'
		}).toString()
	});
	const data = (await res.json().catch(() => ({}))) as TokenResponse;
	if (!res.ok || !data.access_token) {
		throw new Error(data.error_description ?? data.error ?? 'Google token csere sikertelen.');
	}
	return data.access_token;
}

/* Google profil lekérése access tokennel. Hibánál dob. */
export async function fetchGoogleProfile(accessToken: string): Promise<GoogleProfile> {
	const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
		headers: { authorization: `Bearer ${accessToken}` }
	});
	const data = (await res.json().catch(() => ({}))) as Partial<GoogleProfile>;
	if (!res.ok || !data.email || !data.sub) {
		throw new Error('Google profil lekérése sikertelen.');
	}
	return {
		sub: String(data.sub),
		email: String(data.email).trim().toLowerCase(),
		email_verified: data.email_verified === true,
		name: String(data.name ?? '').trim()
	};
}

/* Profil ellenőrzése: verified email + engedélyezett domain + név fallback. */
export function validateGoogleProfile(p: GoogleProfile): {
	email: string;
	name: string;
	sub: string;
	school_id: string;
} {
	if (!p.email_verified) throw new Error('A Google fiók e-mail címe nincs megerősítve.');
	const email = p.email.trim().toLowerCase();
	const school_id = schoolIdFromEmail(email);
	if (!isAllowedEmail(email)) {
		throw new Error(
			`Csak iskolai Google fiókkal lehet belépni (${ALLOWED_DOMAINS.map((d) => `@${d}`).join(', ')}).`
		);
	}
	const name = p.name.trim().replace(/\s+/g, ' ').slice(0, 80) || email.split('@')[0];
	if (name.length < 2) throw new Error('A Google fiókhoz nem tartozik megjeleníthető név.');
	return { email, name, sub: p.sub, school_id };
}
