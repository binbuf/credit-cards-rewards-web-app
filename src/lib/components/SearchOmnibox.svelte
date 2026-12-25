<script lang="ts">
	import type { Category, SavedMerchantMapping } from '$lib/schemas/index.js';
	import type { LocationHint, OfflineSearchEngine, SearchResultItem } from '$lib/search/index.js';

	interface Props {
		searchEngine: OfflineSearchEngine | null;
		savedMerchantCategories?: Record<string, SavedMerchantMapping>;
		featuredCategories: Category[];
		query: string;
		activeSelection: SearchResultItem | null;
		onSelect: (
			item: SearchResultItem,
			meta: {
				queryText: string;
				locationHint?: LocationHint;
				suggestedSubcategories?: SearchResultItem[];
				isCategoryChip?: boolean;
			}
		) => void;
		onClear: () => void;
		onQueryChange: (value: string) => void;
	}

	let {
		searchEngine,
		savedMerchantCategories = {},
		featuredCategories,
		query,
		activeSelection,
		onSelect,
		onClear,
		onQueryChange
	}: Props = $props();

	let isOpen = $state(false);
	let highlightedIndex = $state(0);
	let inputEl: HTMLInputElement | undefined = $state();

	const listboxId = 'cardwise-search-listbox';

	let searchResponse = $derived.by(() => {
		const trimmed = query.trim();
		if (!trimmed || !searchEngine) return null;
		return searchEngine.search(trimmed, { limit: 8, savedMerchantCategories });
	});

	let options = $derived(searchResponse?.results ?? []);

	let optionViews = $derived(
		options.map((option) => ({
			option,
			badge: confidenceBadge(option.confidence)
		}))
	);

	let featuredCategoryViews = $derived(
		featuredCategories.map((category) => ({
			category,
			isSelected:
				activeSelection?.kind === 'category' && activeSelection.categoryId === category.id
		}))
	);

	$effect(() => {
		// Reset highlighted option whenever option list changes
		if (options.length === 0) {
			highlightedIndex = -1;
		} else if (highlightedIndex < 0 || highlightedIndex >= options.length) {
			highlightedIndex = 0;
		}
	});

	function selectOption(item: SearchResultItem): void {
		isOpen = false;
		onSelect(item, {
			queryText: query.trim() || item.label,
			locationHint: searchResponse?.locationHint,
			suggestedSubcategories: searchResponse?.suggestedSubcategories
		});
	}

	function handleCategoryChip(category: Category): void {
		isOpen = false;
		const manual = searchEngine?.createManualCategorySelection(category.id, {
			label: category.name
		}) ?? {
			id: `cat:${category.id}`,
			kind: 'category' as const,
			confidence: 'curated' as const,
			label: category.name,
			subtitle: `Category · ${category.shortName}`,
			categoryId: category.id,
			category,
			score: 1000
		};
		onSelect(manual, {
			queryText: category.name,
			isCategoryChip: true
		});
	}

	function handleInput(event: Event): void {
		const value = (event.currentTarget as HTMLInputElement).value;
		onQueryChange(value);
		isOpen = value.trim().length > 0;
		highlightedIndex = 0;
		if (value.trim().length === 0 && activeSelection) {
			onClear();
		}
	}

	function handleKeydown(event: KeyboardEvent): void {
		if (event.key === 'ArrowDown') {
			event.preventDefault();
			if (!isOpen && options.length > 0) {
				isOpen = true;
				highlightedIndex = 0;
			} else if (options.length > 0) {
				highlightedIndex = (highlightedIndex + 1) % options.length;
			}
			return;
		}

		if (event.key === 'ArrowUp') {
			event.preventDefault();
			if (isOpen && options.length > 0) {
				highlightedIndex = (highlightedIndex - 1 + options.length) % options.length;
			}
			return;
		}

		if (event.key === 'Enter') {
			if (options.length > 0) {
				event.preventDefault();
				const chosen = options[highlightedIndex] ?? options[0];
				if (chosen) selectOption(chosen);
			}
			return;
		}

		if (event.key === 'Escape') {
			if (isOpen) {
				event.preventDefault();
				isOpen = false;
			} else if (query || activeSelection) {
				event.preventDefault();
				onClear();
			}
		}
	}

	function handleFocusOut(event: FocusEvent): void {
		const currentTarget = event.currentTarget as HTMLElement;
		const related = event.relatedTarget as Node | null;
		if (!related || !currentTarget.contains(related)) {
			isOpen = false;
		}
	}

	function handleClearClick(): void {
		isOpen = false;
		onClear();
		inputEl?.focus();
	}

	function confidenceBadge(confidence: SearchResultItem['confidence']): {
		label: string;
		classes: string;
	} {
		if (confidence === 'curated') {
			return {
				label: 'Curated',
				classes:
					'bg-emerald-100 text-emerald-900 dark:bg-emerald-950/80 dark:text-emerald-300'
			};
		}
		if (confidence === 'inferred') {
			return {
				label: 'Inferred',
				classes: 'bg-sky-100 text-sky-900 dark:bg-sky-950/80 dark:text-sky-300'
			};
		}
		return {
			label: 'Unknown',
			classes: 'bg-amber-100 text-amber-900 dark:bg-amber-950/80 dark:text-amber-300'
		};
	}
</script>

<div class="space-y-3" onfocusout={handleFocusOut}>
	<!-- Combobox Input Wrapper -->
	<div class="relative">
		<div class="relative flex items-center">
			<span
				class="pointer-events-none absolute left-3.5 text-slate-400 dark:text-slate-500"
				aria-hidden="true"
			>
				<svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
					<circle cx="11" cy="11" r="7" />
					<path d="m20 20-3.5-3.5" stroke-linecap="round" />
				</svg>
			</span>

			<input
				bind:this={inputEl}
				type="text"
				role="combobox"
				aria-label="Search category, store, US city, or 4-digit MCC"
				aria-autocomplete="list"
				aria-expanded={isOpen && options.length > 0}
				aria-controls={listboxId}
				aria-activedescendant={isOpen && options[highlightedIndex]
					? `search-opt-${highlightedIndex}`
					: undefined}
				autocomplete="off"
				spellcheck="false"
				placeholder="Search category, store, US city, or MCC (e.g. Costco, Dining, 5411)..."
				value={query}
				oninput={handleInput}
				onfocus={() => {
					if (query.trim().length > 0 && options.length > 0) isOpen = true;
				}}
				onkeydown={handleKeydown}
				class="min-h-12 w-full rounded-2xl border border-slate-300 bg-white py-3 pl-11 pr-12 text-base text-slate-900 shadow-xs placeholder:text-slate-400 focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white dark:placeholder:text-slate-500 dark:focus:border-sky-400"
			/>

			{#if query || activeSelection}
				<button
					type="button"
					onclick={handleClearClick}
					aria-label="Clear search"
					class="absolute right-1 inline-flex h-11 w-11 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
				>
					<svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
						<path d="M18 6 6 18M6 6l12 12" stroke-linecap="round" />
					</svg>
				</button>
			{/if}
		</div>

		<!-- Autocomplete Dropdown -->
		{#if isOpen && options.length > 0}
			<div
				class="absolute inset-x-0 top-full z-40 mt-2 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl dark:border-slate-700 dark:bg-slate-900"
			>
				{#if searchResponse?.locationHint}
					<div
						class="flex items-center justify-between border-b border-slate-100 bg-slate-50/90 px-4 py-2 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950/70 dark:text-slate-300"
					>
						<span>
							US location detected locally:
							<strong class="font-semibold text-slate-900 dark:text-white">
								{searchResponse.locationHint.stateName} ({searchResponse.locationHint.stateCode})
							</strong>
						</span>
						<span class="font-mono text-[11px] text-emerald-700 dark:text-emerald-400">
							On-device
						</span>
					</div>
				{/if}

				<ul
					id={listboxId}
					role="listbox"
					aria-label="Offline search suggestions"
					class="max-h-80 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800"
				>
					{#each optionViews as entry, idx (entry.option.id)}
						<li
							id={`search-opt-${idx}`}
							role="option"
							aria-selected={idx === highlightedIndex}
						>
							<button
								type="button"
								tabindex="-1"
								onmousedown={(e) => e.preventDefault()}
								onmouseenter={() => (highlightedIndex = idx)}
								onclick={() => selectOption(entry.option)}
								class="flex min-h-12 w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition {idx ===
								highlightedIndex
									? 'bg-sky-50 dark:bg-sky-950/60'
									: 'hover:bg-slate-50 dark:hover:bg-slate-800/60'}"
							>
								<div class="min-w-0 flex-1">
									<p class="truncate text-sm font-semibold text-slate-900 dark:text-white">
										{entry.option.label}
									</p>
									<p class="truncate text-xs text-slate-500 dark:text-slate-400">
										{entry.option.subtitle}
									</p>
								</div>
								<span
									class="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold {entry.badge.classes}"
								>
									{entry.badge.label}
								</span>
							</button>
						</li>
					{/each}
				</ul>
			</div>
		{/if}
	</div>

	<!-- Swipeable Quick-Tap Featured Category Chips -->
	<div
		class="no-scrollbar -mx-4 flex items-center gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0"
		role="group"
		aria-label="Quick categories"
	>
		{#each featuredCategoryViews as entry (entry.category.id)}
			<button
				type="button"
				onclick={() => handleCategoryChip(entry.category)}
				aria-pressed={entry.isSelected}
				class="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium transition {entry.isSelected
					? 'border-sky-700 bg-sky-700 text-white shadow-xs dark:border-sky-500 dark:bg-sky-500 dark:text-slate-950'
					: 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-slate-700 dark:hover:bg-slate-800'}"
			>
				{entry.category.shortName}
			</button>
		{/each}
	</div>
</div>
