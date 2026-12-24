import type { VoiceId } from '@mintplex-labs/piper-tts-web';
import type { Lang } from 'phoneme-engine';

export type VoiceGender = 'male' | 'female';
export type SupportedVoiceLang = 'hu' | 'en' | 'de' | 'it';
export type SupportedPhonemeLang = 'en' | 'de' | 'it';

export interface PiperVoiceSpec {
	id: VoiceId;
	label: string;
	quality: string;
	gender: VoiceGender;
	sampleText: string;
	sampleUrl: string;
	approxSizeMb: number;
}

export interface LanguageVoiceGroup {
	lang: SupportedVoiceLang;
	title: string;
	speechLang: string;
	voices: Record<VoiceGender, PiperVoiceSpec>;
}

/** Piper TTS hangok magyar, angol, német és olasz nyelvhez (a @mintplex-labs/piper-tts-web által támogatott hivatalos modellek). */
export const PIPER_LANGUAGE_GROUPS: LanguageVoiceGroup[] = [
	{
		lang: 'hu',
		title: 'Magyar',
		speechLang: 'hu-HU',
		voices: {
			male: {
				id: 'hu_HU-imre-medium',
				label: 'imre',
				quality: 'medium',
				gender: 'male',
				sampleText: 'Szia, üdvözöllek a Leardyben! Gyakoroljuk együtt a helyes kiejtést.',
				sampleUrl: '/audio/piper-samples/hu_HU-imre-medium.mp3',
				approxSizeMb: 60
			},
			female: {
				id: 'hu_HU-berta-medium',
				label: 'berta',
				quality: 'medium',
				gender: 'female',
				sampleText: 'Szia, üdvözöllek a Leardyben! Gyakoroljuk együtt a helyes kiejtést.',
				sampleUrl: '/audio/piper-samples/hu_HU-berta-medium.mp3',
				approxSizeMb: 60
			}
		}
	},
	{
		lang: 'en',
		title: 'Angol',
		speechLang: 'en-GB',
		voices: {
			male: {
				id: 'en_GB-northern_english_male-medium',
				label: 'northern_english_male',
				quality: 'medium',
				gender: 'male',
				sampleText: 'Hello, welcome to Leardy. Let us practice pronunciation together.',
				sampleUrl: '/audio/piper-samples/en_GB-northern_english_male-medium.mp3',
				approxSizeMb: 60
			},
			female: {
				id: 'en_GB-alba-medium',
				label: 'alba',
				quality: 'medium',
				gender: 'female',
				sampleText: 'Hello, welcome to Leardy. Let us practice pronunciation together.',
				sampleUrl: '/audio/piper-samples/en_GB-alba-medium.mp3',
				approxSizeMb: 60
			}
		}
	},
	{
		lang: 'de',
		title: 'Német',
		speechLang: 'de-DE',
		voices: {
			male: {
				id: 'de_DE-thorsten-medium',
				label: 'thorsten',
				quality: 'medium',
				gender: 'male',
				sampleText: 'Hallo, willkommen bei Leardy. Lass uns zusammen die Aussprache üben.',
				sampleUrl: '/audio/piper-samples/de_DE-thorsten-medium.mp3',
				approxSizeMb: 60
			},
			female: {
				id: 'de_DE-ramona-low',
				label: 'ramona',
				quality: 'low',
				gender: 'female',
				sampleText: 'Hallo, willkommen bei Leardy. Lass uns zusammen die Aussprache üben.',
				sampleUrl: '/audio/piper-samples/de_DE-ramona-low.mp3',
				approxSizeMb: 60
			}
		}
	},
	{
		lang: 'it',
		title: 'Olasz',
		speechLang: 'it-IT',
		voices: {
			male: {
				id: 'it_IT-riccardo-x_low',
				label: 'riccardo',
				quality: 'x_low',
				gender: 'male',
				sampleText: 'Ciao, benvenuto su Leardy. Esercitiamoci insieme nella pronuncia.',
				sampleUrl: '/audio/piper-samples/it_IT-riccardo-x_low.mp3',
				approxSizeMb: 27
			},
			female: {
				id: 'it_IT-serena-medium',
				label: 'serena',
				quality: 'medium',
				gender: 'female',
				sampleText: 'Ciao, benvenuto su Leardy. Esercitiamoci insieme nella pronuncia.',
				sampleUrl: '/audio/piper-samples/it_IT-serena-medium.mp3',
				approxSizeMb: 61
			}
		}
	}
];

export function getVoiceGroup(lang: SupportedVoiceLang): LanguageVoiceGroup {
	return PIPER_LANGUAGE_GROUPS.find((g) => g.lang === lang) ?? PIPER_LANGUAGE_GROUPS[0];
}

export function getVoiceSpec(lang: SupportedVoiceLang, gender: VoiceGender): PiperVoiceSpec {
	return getVoiceGroup(lang).voices[gender];
}

/** Tantárgyhoz / beszédnyelvhez tartozó Piper TTS hangnyelv felismerése (hu, en, de, it). */
export function voiceLangForSpeechLang(speechLang?: string | null): SupportedVoiceLang | null {
	const s = (speechLang ?? '').toLowerCase();
	if (s.startsWith('hu')) return 'hu';
	if (s.startsWith('en')) return 'en';
	if (s.startsWith('de')) return 'de';
	if (s.startsWith('it')) return 'it';
	return null;
}

/** Tantárgyhoz / beszédnyelvhez tartozó phoneme-engine nyelv felismerése (en, de, it). */
export function phonemeLangForSpeechLang(speechLang?: string | null): SupportedPhonemeLang | null {
	const s = (speechLang ?? '').toLowerCase();
	if (s.startsWith('en')) return 'en';
	if (s.startsWith('de')) return 'de';
	if (s.startsWith('it')) return 'it';
	return null;
}

export function isSupportedVoiceLang(lang: Lang): lang is SupportedPhonemeLang {
	return lang === 'en' || lang === 'de' || lang === 'it';
}

export function speechLangForVoiceLang(lang: SupportedVoiceLang): string {
	if (lang === 'hu') return 'hu-HU';
	if (lang === 'en') return 'en-GB';
	if (lang === 'de') return 'de-DE';
	return 'it-IT';
}

export function speechLangForPhonemeLang(lang: Lang): string {
	if (lang === 'en') return 'en-GB';
	if (lang === 'de') return 'de-DE';
	if (lang === 'it') return 'it-IT';
	return 'es-ES';
}
