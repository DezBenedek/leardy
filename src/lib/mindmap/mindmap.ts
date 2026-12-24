/* Gondolattérkép (mindmap) adatmodell és fa-segédek.
   Tiszta TypeScript, kliensen és szerveren egyaránt használható. */

export interface MindmapNode {
	id: string;
	text: string;
	note?: string;
	children: MindmapNode[];
}

export const MAX_MINDMAP_NODES = 120;
export const MAX_NODE_TEXT_LEN = 120;
export const MAX_NODE_NOTE_LEN = 600;
export const MAX_MINDMAP_DEPTH = 6;

export function newNodeId(): string {
	return `n-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function createDefaultMindmap(title: string): MindmapNode {
	return {
		id: 'root',
		text: title.trim() || 'Főtéma',
		children: []
	};
}

export function countMindmapNodes(root: MindmapNode | null | undefined): number {
	if (!root) return 0;
	let total = 1;
	for (const child of root.children ?? []) {
		total += countMindmapNodes(child);
	}
	return total;
}

export function findNode(root: MindmapNode, id: string): MindmapNode | null {
	if (root.id === id) return root;
	for (const child of root.children) {
		const hit = findNode(child, id);
		if (hit) return hit;
	}
	return null;
}

export function findParent(root: MindmapNode, childId: string): { parent: MindmapNode; index: number } | null {
	for (let i = 0; i < root.children.length; i++) {
		if (root.children[i].id === childId) return { parent: root, index: i };
		const nested = findParent(root.children[i], childId);
		if (nested) return nested;
	}
	return null;
}

export function depthOfNode(root: MindmapNode, id: string, depth = 0): number {
	if (root.id === id) return depth;
	for (const child of root.children) {
		const d = depthOfNode(child, id, depth + 1);
		if (d >= 0) return d;
	}
	return -1;
}

export function cloneTree(node: MindmapNode): MindmapNode {
	return {
		id: node.id,
		text: node.text,
		...(node.note ? { note: node.note } : {}),
		children: node.children.map(cloneTree)
	};
}

export function addChildNode(root: MindmapNode, parentId: string, text: string): { root: MindmapNode; newId: string } | null {
	if (countMindmapNodes(root) >= MAX_MINDMAP_NODES) return null;
	if (depthOfNode(root, parentId) >= MAX_MINDMAP_DEPTH) return null;
	const copy = cloneTree(root);
	const parent = findNode(copy, parentId);
	if (!parent) return null;
	const id = newNodeId();
	parent.children.push({ id, text: text.trim().slice(0, MAX_NODE_TEXT_LEN) || 'Új elem', children: [] });
	return { root: copy, newId: id };
}

export function updateNodeContent(
	root: MindmapNode,
	nodeId: string,
	patch: { text?: string; note?: string }
): MindmapNode {
	const copy = cloneTree(root);
	const node = findNode(copy, nodeId);
	if (!node) return root;
	if (patch.text !== undefined) {
		node.text = patch.text.trim().slice(0, MAX_NODE_TEXT_LEN) || 'Új elem';
	}
	if (patch.note !== undefined) {
		const note = patch.note.trim().slice(0, MAX_NODE_NOTE_LEN);
		if (note) node.note = note;
		else delete node.note;
	}
	return copy;
}

export function removeNode(root: MindmapNode, nodeId: string): MindmapNode {
	if (root.id === nodeId) return root;
	const copy = cloneTree(root);
	const info = findParent(copy, nodeId);
	if (!info) return root;
	info.parent.children.splice(info.index, 1);
	return copy;
}

export function moveSibling(root: MindmapNode, nodeId: string, delta: -1 | 1): MindmapNode {
	const copy = cloneTree(root);
	const info = findParent(copy, nodeId);
	if (!info) return root;
	const target = info.index + delta;
	if (target < 0 || target >= info.parent.children.length) return root;
	const [item] = info.parent.children.splice(info.index, 1);
	info.parent.children.splice(target, 0, item);
	return copy;
}

export function normalizeMindmapTree(raw: unknown, fallbackTitle: string): MindmapNode {
	let count = 0;
	const seenIds = new Set<string>();

	function clean(node: unknown, depth: number, isRoot: boolean): MindmapNode | null {
		if (count >= MAX_MINDMAP_NODES || depth > MAX_MINDMAP_DEPTH) return null;
		if (!node || typeof node !== 'object') return null;
		const obj = node as Record<string, unknown>;
		const rawId = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim().slice(0, 64) : newNodeId();
		const id = isRoot ? 'root' : seenIds.has(rawId) ? newNodeId() : rawId;
		seenIds.add(id);
		const text = typeof obj.text === 'string'
			? obj.text.trim().slice(0, MAX_NODE_TEXT_LEN) || (isRoot ? fallbackTitle || 'Főtéma' : 'Elem')
			: (isRoot ? fallbackTitle || 'Főtéma' : 'Elem');
		const note = typeof obj.note === 'string' ? obj.note.trim().slice(0, MAX_NODE_NOTE_LEN) : '';
		count += 1;
		const children: MindmapNode[] = [];
		if (Array.isArray(obj.children)) {
			for (const ch of obj.children) {
				if (count >= MAX_MINDMAP_NODES) break;
				const parsed = clean(ch, depth + 1, false);
				if (parsed) children.push(parsed);
			}
		}
		return { id, text, ...(note ? { note } : {}), children };
	}

	return clean(raw, 0, true) ?? createDefaultMindmap(fallbackTitle);
}

/** Összes nem-gyökér csomópont azonosítója (kikérdező módhoz). */
export function listStudyNodeIds(root: MindmapNode): string[] {
	const out: string[] = [];
	function walk(node: MindmapNode, isRoot: boolean) {
		if (!isRoot) out.push(node.id);
		for (const child of node.children) walk(child, false);
	}
	walk(root, true);
	return out;
}

/** Összes szöveg összefűzése kereséshez. */
export function mindmapSearchText(root: MindmapNode): string {
	const parts: string[] = [];
	function walk(node: MindmapNode) {
		parts.push(node.text);
		if (node.note) parts.push(node.note);
		for (const child of node.children) walk(child);
	}
	walk(root);
	return parts.join(' ');
}
