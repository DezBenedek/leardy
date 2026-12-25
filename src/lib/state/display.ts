import { browser } from '$app/environment';
import type { AppSettings } from '$lib/state/settings';

/* Megjelenési beállítások alkalmazása a <html> elemen.
   - data-lefontfam: system | modern | book | excalifont (betűtípus)
   - .reduce-motion: animációk kikapcsolása (az OS prefers-reduced-motion mellé)
   - .compact: sűrűbb listák, kisebb térközök
   - --reader-scale: a leckeolvasó szövegmérete (a Beállításokban állítható)
   - --color-brand-*: a választott márkaszínből számolt paletta
   A Beállítások oldal és a layout is hívja, az app.html pedig már az első
   paint előtt beállítja ugyanezt a villanás ellen. */

type DisplayPick = Pick<AppSettings, 'fontFamily' | 'reduceMotion' | 'compactList' | 'readerFontScale' | 'brandColor'>;

function hexToRgb(hex: string): [number, number, number] | null {
	const m = /^#([0-9a-f]{6})$/.exec(hex.trim().toLowerCase());
	if (!m) return null;
	const v = m[1];
	return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16)];
}

function toHex(r: number, g: number, b: number): string {
	const c = (n: number) => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, '0');
	return `#${c(r)}${c(g)}${c(b)}`;
}

export function brandPalette(baseHex: string): { 50: string; 100: string; 500: string; 600: string; 700: string } {
	const rgb = hexToRgb(baseHex);
	if (!rgb) {
		return { 50: '#e8ebff', 100: '#d9ddff', 500: '#4255ff', 600: '#3a4be0', 700: '#2c38a8' };
	}
	const [r, g, b] = rgb;
	const mixWhite = (t: number) => toHex(r * t + 255 * (1 - t), g * t + 255 * (1 - t), b * t + 255 * (1 - t));
	const darken = (f: number) => toHex(r * f, g * f, b * f);
	const base = toHex(r, g, b);
	return { 50: mixWhite(0.12), 100: mixWhite(0.2), 500: base, 600: darken(0.88), 700: darken(0.66) };
}

export function applyBrandColor(baseHex: string): void {
	if (!browser) return;
	try {
		const p = brandPalette(baseHex);
		const el = document.documentElement;
		el.style.setProperty('--color-brand-50', p[50]);
		el.style.setProperty('--color-brand-100', p[100]);
		el.style.setProperty('--color-brand-500', p[500]);
		el.style.setProperty('--color-brand-600', p[600]);
		el.style.setProperty('--color-brand-700', p[700]);
	} catch {
		// nem kritikus
	}
}

export function applyDisplaySettings(s: DisplayPick): void {
	if (!browser) return;
	try {
		const el = document.documentElement;
		el.dataset.lefontfam = s.fontFamily;
		el.classList.toggle('reduce-motion', s.reduceMotion);
		el.classList.toggle('compact', s.compactList);
		el.style.setProperty('--reader-scale', String(s.readerFontScale));
		applyBrandColor(s.brandColor);
	} catch {
		// nem kritikus
	}
}

/* Animálhat-e az app most? Hamis, ha a felhasználó a Beállításokban
   kikapcsolta a mozgást, vagy az OS kér nyugodt felületet.
   A Drawer, a Sheet és az oldal-áttűnés ezt nézi, mert a JS-vezérelt
   mozgásokat (Svelte transition, rAF) a CSS-szabály nem állítja le. */
export function shouldAnimate(): boolean {
	if (!browser) return false;
	try {
		if (document.documentElement.classList.contains('reduce-motion')) return false;
		if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
	} catch {
		// ismeretlen környezet: inkább animálunk
		return true;
	}
	return true;
}
