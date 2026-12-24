<script lang="ts">
	import { Check, Folder, FolderCheck, Plus } from '@lucide/svelte';
	import Button from '$lib/ui/Button.svelte';
	import Sheet from '$lib/ui/Sheet.svelte';
	import type { Collection } from './collections-api';
	import { cardInput, optRowBtn, optTile } from './library-ui';

	interface Props {
		open: boolean;
		itemTitle: string;
		collections: Collection[];
		selectedIds: string[];
		busy: boolean;
		onClose: () => void;
		onToggle: (collectionId: string) => Promise<void>;
		onCreateAndAssign: (title: string) => Promise<boolean>;
	}

	let {
		open,
		itemTitle,
		collections,
		selectedIds,
		busy,
		onClose,
		onToggle,
		onCreateAndAssign
	}: Props = $props();

	let newTitle = $state('');
	let creating = $state(false);

	$effect(() => {
		if (!open) newTitle = '';
	});

	async function submitCreate(e?: Event) {
		e?.preventDefault();
		const title = newTitle.trim();
		if (!title || creating) return;
		creating = true;
		try {
			const ok = await onCreateAndAssign(title);
			if (ok) newTitle = '';
		} finally {
			creating = false;
		}
	}
</script>

<Sheet {open} label="Gyűjteménybe rendezés" title="Gyűjteménybe rendezés" {onClose}>
	{#if itemTitle}
		<p class="mt-1 truncate text-[13px] font-medium text-stone-500 dark:text-stone-400">
			{itemTitle}
		</p>
	{/if}

	{#if collections.length > 0}
		<ul class="-mx-1 mt-3 space-y-0.5">
			{#each collections as c (c.id)}
				{@const selected = selectedIds.includes(c.id)}
				<li>
					<button
						type="button"
						disabled={busy}
						aria-pressed={selected}
						onclick={() => void onToggle(c.id)}
						class={[
							optRowBtn,
							'disabled:opacity-60',
							selected ? 'bg-brand-50 dark:bg-brand-500/20' : 'hover:bg-stone-100 dark:hover:bg-white/5'
						]}
					>
						<span class={optTile(selected)}>
							{#if selected}
								<FolderCheck size={18} aria-hidden="true" />
							{:else}
								<Folder size={18} aria-hidden="true" />
							{/if}
						</span>
						<span class="min-w-0 flex-1">
							<span class="block truncate text-[15px] font-extrabold text-ink-900 dark:text-white">{c.title}</span>
							<span class="block text-[12px] font-medium text-stone-500 dark:text-stone-400">
								{selected ? 'Hozzáadva' : 'Koppints a hozzáadáshoz'}
							</span>
						</span>
						{#if selected}
							<Check size={18} strokeWidth={3} class="shrink-0 text-brand-600 dark:text-white" aria-hidden="true" />
						{/if}
					</button>
				</li>
			{/each}
		</ul>
	{:else}
		<p class="mt-3 rounded-2xl bg-stone-50 px-3.5 py-2.5 text-[12px] font-medium text-stone-500 dark:bg-white/5 dark:text-stone-400">
			Még nincs gyűjteményed. Hozd létre az elsőt lent, és ez az elem máris bekerül.
		</p>
	{/if}

	<form onsubmit={submitCreate} class="mt-4 flex items-center gap-2 border-t border-stone-200 pt-4 dark:border-white/10">
		<input
			type="text"
			bind:value={newTitle}
			maxlength={60}
			placeholder="Új gyűjtemény neve…"
			aria-label="Új gyűjtemény neve"
			class={cardInput}
		/>
		<button
			type="submit"
			disabled={creating || busy || !newTitle.trim()}
			aria-label="Új gyűjtemény létrehozása és hozzáadás"
			class="inline-flex h-[42px] shrink-0 items-center gap-1.5 rounded-xl bg-brand-500 px-3.5 text-sm font-bold text-white transition hover:bg-brand-600 active:scale-[0.98] disabled:opacity-50 motion-reduce:transition-none"
		>
			<Plus size={17} strokeWidth={2.6} aria-hidden="true" />
			<span class="hidden sm:inline">Hozzáad</span>
		</button>
	</form>

	{#snippet footer()}
		<Button block size="lg" variant="outline" onclick={onClose}>Kész</Button>
	{/snippet}
</Sheet>
