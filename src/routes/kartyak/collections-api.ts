import { mutationFetch } from '$lib/platform/mutation-fetch';
import { privateFetch } from '$lib/content/offline-api';

export interface Collection {
	id: string;
	title: string;
	sort: number;
	createdAt: number;
	itemKeys: string[];
}

export const COLLECTION_SCOPE_KEY = 'leardy-feladataim-collection';

export function loadSavedCollection(): string {
	if (typeof localStorage === 'undefined') return '';
	try {
		return localStorage.getItem(COLLECTION_SCOPE_KEY) ?? '';
	} catch {
		return '';
	}
}

export function saveCollectionScope(id: string) {
	if (typeof localStorage === 'undefined') return;
	try {
		if (id) localStorage.setItem(COLLECTION_SCOPE_KEY, id);
		else localStorage.removeItem(COLLECTION_SCOPE_KEY);
	} catch {
		// tiltott tároló
	}
}

export async function fetchCollectionsRaw(): Promise<Collection[]> {
	const res = await privateFetch('/api/collections');
	if (!res.ok) throw new Error(`http ${res.status}`);
	const j = await res.json();
	return Array.isArray(j.collections) ? j.collections : [];
}

export async function createCollectionApi(title: string): Promise<Collection> {
	const res = await mutationFetch('/api/collections', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ title })
	});
	const j = await res.json().catch(() => ({}));
	if (!res.ok || !j.collection) throw new Error(j.error ?? 'Nem sikerült létrehozni a gyűjteményt.');
	return j.collection as Collection;
}

export async function renameCollectionApi(id: string, title: string): Promise<void> {
	const res = await mutationFetch(`/api/collections/${encodeURIComponent(id)}`, {
		method: 'PATCH',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ title })
	});
	const j = await res.json().catch(() => ({}));
	if (!res.ok) throw new Error(j.error ?? 'Nem sikerült átnevezni a gyűjteményt.');
}

export async function deleteCollectionApi(id: string): Promise<void> {
	const res = await mutationFetch(`/api/collections/${encodeURIComponent(id)}`, {
		method: 'DELETE'
	});
	const j = await res.json().catch(() => ({}));
	if (!res.ok) throw new Error(j.error ?? 'Nem sikerült törölni a gyűjteményt.');
}

export async function setItemCollectionsApi(itemKey: string, collectionIds: string[]): Promise<string[]> {
	const res = await mutationFetch('/api/collections/items', {
		method: 'PUT',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ itemKey, collectionIds })
	});
	const j = await res.json().catch(() => ({}));
	if (!res.ok) throw new Error(j.error ?? 'Nem sikerült menteni a besorolást.');
	return Array.isArray(j.collectionIds) ? j.collectionIds : collectionIds;
}
