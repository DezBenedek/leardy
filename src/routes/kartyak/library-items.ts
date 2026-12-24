import { privateFetch } from '$lib/content/offline-api';
import type { Package } from '$lib/curriculum/curriculum';
import { normHu } from '$lib/deck/deck-history';
import { pkgHaystack } from './library-format';

export type FeladatKind = 'cards' | 'quiz' | 'mindmap';

export interface PersonalQuizSummary {
	id: string;
	title: string;
	description: string;
	subjectId: string | null;
	levelId: string | null;
	subjectTitle: string;
	levelTitle: string;
	createdAt: number;
	updatedAt: number;
	questionCount: number;
}

export interface MindmapSummary {
	id: string;
	title: string;
	description: string;
	subjectId: string | null;
	levelId: string | null;
	subjectTitle: string;
	levelTitle: string;
	createdAt: number;
	updatedAt: number;
	nodeCount: number;
	searchText: string;
}

export interface FeladatItem {
	/** Egységes azonosító a gyűjteményekhez és rendezéshez: deck:, pack:, cards:, pquiz:, mindmap: */
	key: string;
	kind: FeladatKind;
	title: string;
	description: string;
	href: string;
	mine: boolean;
	subjectId: string;
	levelId: string;
	subjectTitle: string;
	levelTitle: string;
	itemCount: number;
	searchHaystack: string;
	meta: string;
	updatedAt: number;
}

export async function fetchPersonalQuizzesRaw(): Promise<PersonalQuizSummary[]> {
	const res = await privateFetch('/api/personal-quizzes');
	if (!res.ok) throw new Error(`http ${res.status}`);
	const j = await res.json();
	return Array.isArray(j.quizzes) ? j.quizzes : [];
}

export async function fetchMindmapsRaw(): Promise<MindmapSummary[]> {
	const res = await privateFetch('/api/mindmaps');
	if (!res.ok) throw new Error(`http ${res.status}`);
	const j = await res.json();
	return Array.isArray(j.mindmaps) ? j.mindmaps : [];
}

export function packageToFeladatItem(
	p: Package,
	describeFn: (pkg: Package) => string
): FeladatItem {
	return {
		key: p.quizId,
		kind: 'cards',
		title: p.title,
		description: p.description ?? '',
		href: `/kartyak/${encodeURIComponent(p.quizId)}`,
		mine: !!p.mine,
		subjectId: p.subjectId ?? '',
		levelId: p.levelId ?? '',
		subjectTitle: p.subjectTitle ?? '',
		levelTitle: p.levelTitle ?? '',
		itemCount: p.questionCount,
		searchHaystack: pkgHaystack(p),
		meta: describeFn(p),
		updatedAt: 0
	};
}

export function quizToFeladatItem(
	q: PersonalQuizSummary,
	activeSubjectId: string
): FeladatItem {
	const parts: string[] = [];
	if (q.subjectTitle && !(activeSubjectId && q.subjectId === activeSubjectId)) parts.push(q.subjectTitle);
	parts.push('Kvíz');
	parts.push(`${q.questionCount} kérdés`);
	return {
		key: `pquiz:${q.id}`,
		kind: 'quiz',
		title: q.title,
		description: q.description ?? '',
		href: `/feladataim/kviz/${encodeURIComponent(q.id)}`,
		mine: true,
		subjectId: q.subjectId ?? '',
		levelId: q.levelId ?? '',
		subjectTitle: q.subjectTitle ?? '',
		levelTitle: q.levelTitle ?? '',
		itemCount: q.questionCount,
		searchHaystack: normHu([q.title, q.description, q.subjectTitle, q.levelTitle].filter(Boolean).join(' ')),
		meta: parts.join(' · '),
		updatedAt: q.updatedAt ?? 0
	};
}

export function mindmapToFeladatItem(
	m: MindmapSummary,
	activeSubjectId: string
): FeladatItem {
	const parts: string[] = [];
	if (m.subjectTitle && !(activeSubjectId && m.subjectId === activeSubjectId)) parts.push(m.subjectTitle);
	parts.push('Gondolattérkép');
	parts.push(`${m.nodeCount} pont`);
	return {
		key: `mindmap:${m.id}`,
		kind: 'mindmap',
		title: m.title,
		description: m.description ?? '',
		href: `/feladataim/terkep/${encodeURIComponent(m.id)}`,
		mine: true,
		subjectId: m.subjectId ?? '',
		levelId: m.levelId ?? '',
		subjectTitle: m.subjectTitle ?? '',
		levelTitle: m.levelTitle ?? '',
		itemCount: m.nodeCount,
		searchHaystack: normHu([m.title, m.description, m.subjectTitle, m.levelTitle, m.searchText].filter(Boolean).join(' ')),
		meta: parts.join(' · '),
		updatedAt: m.updatedAt ?? 0
	};
}
