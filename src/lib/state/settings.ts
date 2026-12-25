import { browser } from '$app/environment';

/* Közös app-beállítások (localStorage: leardy-settings).
   A beállítások oldal írja, a QuickPractice és társai olvassák. */

export const FONT_FAMILY_CHOICES = [
	'system',
	'modern',
	'plus-jakarta',
	'dm-sans',
	'nunito',
	'lexend',
	'atkinson',
	'outfit',
	'space-grotesk',
	'book',
	'lora',
	'merriweather',
	'jetbrains-mono',
	'excalifont',
	'patrick-hand'
] as const;

export type FontFamilyChoice = (typeof FONT_FAMILY_CHOICES)[number];

export type PronIpaMode = 'never' | 'word' | 'always';
export type PronRecordMode = 'auto' | 'manual';

export interface AppSettings {
	reminder: boolean;
	/** Napi emlékeztető időpontja "HH:MM" formátumban. Minden nap szól. */
	reminderTime: string;
	/** Push értesítések: új tantermi üzenet, új tantermi feladat, új jegy, új funkciók. */
	pushClassMessage: boolean;
	pushClassTask: boolean;
	pushGrades: boolean;
	pushFeatures: boolean;
	/** Határidő-emlékeztető: 24 órán belül lejáró tantermi feladat/beadandó. */
	dueSoon: boolean;
	/** Némított osztályok id listája: innen nem jön tantermi értesítés. */
	mutedClassrooms: string[];
	/** @deprecated Mar nem hasznaljuk az ertesiteseknel, csak migracios okbol marad. */
	sounds: boolean;
	autoAudio: boolean;
	/** Véletlen gyors-kvíz kérdésszáma (1-50). */
	quickQuizCount: number;
	/** Betűtípus: rendszer (telefon alapja), modern, könyvszerű vagy Excalifont. */
	fontFamily: FontFamilyChoice;
	/** Márkaszín alapja hex formában, például #4255ff. */
	brandColor: string;
	/** Mozgás csökkentése: kikapcsolja az animációkat. */
	reduceMotion: boolean;
	/** Kompakt lista: sűrűbb kártya- és leckelista. */
	compactList: boolean;
	/** Minden bekezdés kinyitása a lecke megnyitásakor. */
	openAllLessonSections: boolean;
	/** Leckeolvasó szövegmérete (0.85-1.5, 1 a normál). */
	readerFontScale: number;
	/** A szerkesztő tartalommezői teljes magasságban indulnak. */
	expandEditorTextareas: boolean;
	/** Szógyakorlás szakasz a főoldalon. */
	homeWords: boolean;
	/** Kikapcsolt nyelvek a főoldali szógyakorlásnál (tantárgy azonosítók). */
	hiddenWordSubjects: string[];
	/** AI / Piper TTS hangválasztás nyelvenként (male | female). */
	aiVoiceHu: 'male' | 'female';
	aiVoiceEn: 'male' | 'female';
	aiVoiceDe: 'male' | 'female';
	aiVoiceIt: 'male' | 'female';
	/** Kiejtésgyakorló: fonetikus (IPA) átírás megjelenítése. */
	pronIpaMode: PronIpaMode;
	/** Kiejtésgyakorló: alapértelmezett felvételi mód (null: eszközalapú automatikus döntés). */
	pronRecordMode: PronRecordMode | null;
	/** Kiejtésgyakorló: élő mondatkövetés felvétel közben. */
	pronLiveTracking: boolean;
	/** Kiejtésgyakorló: hangsúlyos szótagokat jelző aláhúzás. */
	pronShowStressBars: boolean;
	/** Kiejtésgyakorló: eredmény után automatikus visszakapcsolás figyelő módba. */
	pronAutoResume: boolean;
	/** Kiejtésgyakorló: rövid segédszövegek (pl. „Koppints egy részre…”). */
	pronShowHints: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
	reminder: true,
	reminderTime: '20:00',
	dueSoon: true,
	mutedClassrooms: [],
	pushClassMessage: true,
	pushClassTask: true,
	pushGrades: true,
	pushFeatures: true,
	sounds: false,
	autoAudio: false,
	quickQuizCount: 10,
	fontFamily: 'system',
	brandColor: '#4255ff',
	reduceMotion: false,
	compactList: false,
	openAllLessonSections: false,
	readerFontScale: 1,
	expandEditorTextareas: false,
	homeWords: true,
	hiddenWordSubjects: [],
	aiVoiceHu: 'female',
	aiVoiceEn: 'female',
	aiVoiceDe: 'male',
	aiVoiceIt: 'female',
	pronIpaMode: 'word',
	pronRecordMode: null,
	pronLiveTracking: true,
	pronShowStressBars: true,
	pronAutoResume: true,
	pronShowHints: false
};

function clampCount(n: unknown): number {
	const v = typeof n === 'number' && Number.isFinite(n) ? Math.round(n) : NaN;
	if (Number.isNaN(v)) return DEFAULT_SETTINGS.quickQuizCount;
	return Math.min(50, Math.max(1, v));
}

function clampTime(t: unknown): string {
	if (typeof t !== 'string') return DEFAULT_SETTINGS.reminderTime;
	const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(t.trim());
	if (!m) return DEFAULT_SETTINGS.reminderTime;
	const h = String(Number(m[1])).padStart(2, '0');
	return `${h}:${m[2]}`;
}

function clampMuted(v: unknown): string[] {
	if (!Array.isArray(v)) return [];
	const ids = v.filter((x) => typeof x === 'string' && (x as string).trim() !== '') as string[];
	return [...new Set(ids)].slice(0, 200);
}

function clampFontFamily(v: unknown): FontFamilyChoice {
	return typeof v === 'string' && (FONT_FAMILY_CHOICES as readonly string[]).includes(v)
		? (v as FontFamilyChoice)
		: 'system';
}

function clampReaderFontScale(v: unknown): number {
	const n = typeof v === 'number' && Number.isFinite(v) ? v : NaN;
	if (Number.isNaN(n)) return DEFAULT_SETTINGS.readerFontScale;
	return Math.min(1.5, Math.max(0.85, n));
}

export const BRAND_COLOR_PRESETS = [
	'#4255ff',
	'#96c800',
	'#45c463',
	'#fcc50f',
	'#ab860e',
	'#c79e57',
	'#966f03'
] as const;

export function normalizeBrandColor(v: unknown): string {
	if (typeof v !== 'string') return DEFAULT_SETTINGS.brandColor;
	let hex = v.trim().toLowerCase();
	if (!hex.startsWith('#')) hex = `#${hex}`;
	if (/^#[0-9a-f]{6}$/.test(hex)) return hex;
	if (/^#[0-9a-f]{3}$/.test(hex)) {
		return `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}`;
	}
	return DEFAULT_SETTINGS.brandColor;
}

function clampIdList(v: unknown): string[] {
	if (!Array.isArray(v)) return [];
	const ids = v.filter((x) => typeof x === 'string' && (x as string).trim() !== '') as string[];
	return [...new Set(ids)].slice(0, 50);
}

function clampVoiceGender(v: unknown, fallback: 'male' | 'female'): 'male' | 'female' {
	return v === 'male' || v === 'female' ? v : fallback;
}

function clampPronIpaMode(v: unknown): PronIpaMode {
	return v === 'never' || v === 'word' || v === 'always' ? v : DEFAULT_SETTINGS.pronIpaMode;
}

function clampPronRecordMode(v: unknown): PronRecordMode | null {
	return v === 'auto' || v === 'manual' ? v : null;
}

export function loadSettings(): AppSettings {
	if (!browser) return { ...DEFAULT_SETTINGS };
	try {
		const raw = localStorage.getItem('leardy-settings');
		if (!raw) return { ...DEFAULT_SETTINGS };
		const parsed = JSON.parse(raw) as Partial<AppSettings>;
		return {
			reminder: parsed.reminder ?? DEFAULT_SETTINGS.reminder,
			reminderTime: clampTime(parsed.reminderTime),
			dueSoon: parsed.dueSoon ?? DEFAULT_SETTINGS.dueSoon,
			mutedClassrooms: clampMuted(parsed.mutedClassrooms),
			pushClassMessage: parsed.pushClassMessage ?? DEFAULT_SETTINGS.pushClassMessage,
			pushClassTask: parsed.pushClassTask ?? DEFAULT_SETTINGS.pushClassTask,
			pushGrades: parsed.pushGrades ?? DEFAULT_SETTINGS.pushGrades,
			pushFeatures: parsed.pushFeatures ?? DEFAULT_SETTINGS.pushFeatures,
			sounds: parsed.sounds ?? DEFAULT_SETTINGS.sounds,
			autoAudio: parsed.autoAudio ?? DEFAULT_SETTINGS.autoAudio,
			quickQuizCount: clampCount(parsed.quickQuizCount),
			fontFamily: clampFontFamily(parsed.fontFamily),
			brandColor: normalizeBrandColor(parsed.brandColor),
			reduceMotion: parsed.reduceMotion ?? DEFAULT_SETTINGS.reduceMotion,
			compactList: parsed.compactList ?? DEFAULT_SETTINGS.compactList,
			openAllLessonSections: parsed.openAllLessonSections === true,
			readerFontScale: clampReaderFontScale(parsed.readerFontScale),
			expandEditorTextareas: parsed.expandEditorTextareas === true,
			homeWords: parsed.homeWords ?? DEFAULT_SETTINGS.homeWords,
			hiddenWordSubjects: clampIdList(parsed.hiddenWordSubjects),
			aiVoiceHu: clampVoiceGender(parsed.aiVoiceHu, DEFAULT_SETTINGS.aiVoiceHu),
			aiVoiceEn: clampVoiceGender(parsed.aiVoiceEn, DEFAULT_SETTINGS.aiVoiceEn),
			aiVoiceDe: clampVoiceGender(parsed.aiVoiceDe, DEFAULT_SETTINGS.aiVoiceDe),
			aiVoiceIt: clampVoiceGender(parsed.aiVoiceIt, DEFAULT_SETTINGS.aiVoiceIt),
			pronIpaMode: clampPronIpaMode(parsed.pronIpaMode),
			pronRecordMode: clampPronRecordMode(parsed.pronRecordMode),
			pronLiveTracking: parsed.pronLiveTracking ?? DEFAULT_SETTINGS.pronLiveTracking,
			pronShowStressBars: parsed.pronShowStressBars ?? DEFAULT_SETTINGS.pronShowStressBars,
			pronAutoResume: parsed.pronAutoResume ?? DEFAULT_SETTINGS.pronAutoResume,
			pronShowHints: parsed.pronShowHints ?? DEFAULT_SETTINGS.pronShowHints
		};
	} catch {
		return { ...DEFAULT_SETTINGS };
	}
}

export function saveSettings(s: AppSettings): void {
	if (!browser) return;
	try {
		localStorage.setItem('leardy-settings', JSON.stringify(s));
	} catch {
		// tiltott storage: nincs mit tenni
	}
	syncNotifPrefs(s);
}

/** A zárt app push a szerveren szűr: némítás és kapcsolók felküldése. */
export async function syncNotifPrefs(s: AppSettings = loadSettings()): Promise<boolean> {
	if (!browser) return false;
	return fetch('/api/push/prefs', {
		method: 'PUT',
		credentials: 'same-origin',
		keepalive: true,
		signal: AbortSignal.timeout(10_000),
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({
			messages: s.pushClassMessage,
			tasks: s.pushClassTask,
			grades: s.pushGrades,
			reminder: s.reminder,
			reminderTime: s.reminderTime,
			timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
			dueSoon: s.dueSoon,
			muted: s.mutedClassrooms
		})
	}).then((response) => response.ok).catch(() => false);
}

/** Némított-e az adott osztály (nem jön onnan tantermi értesítés). */
export function isClassroomMuted(s: AppSettings, classroomId: string): boolean {
	return s.mutedClassrooms.includes(classroomId);
}

/** Osztály némítása / feloldása, új listával tér vissza. */
export function toggleClassroomMuted(s: AppSettings, classroomId: string): string[] {
	if (!classroomId) return s.mutedClassrooms;
	return s.mutedClassrooms.includes(classroomId)
		? s.mutedClassrooms.filter((id) => id !== classroomId)
		: [...s.mutedClassrooms, classroomId].slice(0, 200);
}
