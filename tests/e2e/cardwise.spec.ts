import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test } from '@playwright/test';

function sha256Text(text: string): string {
	return createHash('sha256').update(text, 'utf-8').digest('hex');
}

function readBuiltTriadFiles() {
	const dataDir = resolve(process.cwd(), 'static', 'data');
	const manifest = JSON.parse(readFileSync(join(dataDir, 'manifest.json'), 'utf-8')) as {
		datasetVersion: string;
		compilerVersion: string;
		latestVerifiedAt: string;
		artifacts: {
			catalog: { file: string; sha256: string; bytes: number };
			searchIndex: { file: string; sha256: string; bytes: number };
			gazetteer: { file: string; sha256: string; bytes: number };
		};
	};
	const catalogText = readFileSync(join(dataDir, manifest.artifacts.catalog.file), 'utf-8');
	const searchIndexText = readFileSync(join(dataDir, manifest.artifacts.searchIndex.file), 'utf-8');
	const gazetteerText = readFileSync(join(dataDir, manifest.artifacts.gazetteer.file), 'utf-8');
	return { manifest, catalogText, searchIndexText, gazetteerText };
}

test.describe('Phase 3 Mobile-First UI, Offline Service Worker & Privacy E2E', () => {
	test('minimal-input search, confidence badges (curated/inferred/unknown), manual override, and URL hygiene', async ({
		page
	}) => {
		const requestedPaths: string[] = [];
		page.on('request', (req) => {
			const url = new URL(req.url());
			requestedPaths.push(url.pathname);
		});

		await page.goto('/', { waitUntil: 'networkidle' });
		const combobox = page.getByRole('combobox', {
			name: /Search category, store, US city, or 4-digit MCC/i
		});

		// 1. Curated merchant with network restriction: Costco Wholesale
		await combobox.fill('Costco Wholesale');
		await page.getByRole('option', { name: /Costco Wholesale/i }).first().click();
		await expect(page.getByText('✓ Curated')).toBeVisible();
		await expect(page.getByText(/Costco Wholesale accepts Visa only in-store/i)).toBeVisible();
		await expect(page.getByRole('article', { name: 'Best credit card pick' })).toBeVisible();
		// URL must never leak merchant search terms
		expect(page.url()).not.toContain('Costco');

		// 2. Layer 2 inferred local merchant with US location hint (zero auto-download of /packs/*)
		await combobox.fill("Joe's Pizza Austin TX");
		await page.getByRole('option').first().click();
		await expect(page.getByText('✦ Inferred')).toBeVisible();
		await expect(page.getByText(/Detected US location:.*Texas \(TX\)/i)).toBeVisible();
		expect(requestedPaths.some((p) => p.includes('/packs/'))).toBe(false);
		expect(page.url()).not.toContain('Joe');
		expect(page.url()).not.toContain('Austin');

		// 3. Unknown merchant fallback + manual category override
		await combobox.fill('Acme Holdings LLC');
		await page.getByRole('option').first().click();
		await expect(page.getByText('? Category Unknown')).toBeVisible();
		await page.getByRole('button', { name: 'Pick Category' }).click();
		await page.getByLabel('Choose exact spending category').fill('Supermarkets');
		await page.getByRole('button', { name: 'US Supermarkets' }).click();
		await expect(page.getByText('✓ Curated')).toBeVisible();
		await expect(page.getByText(/Blue Cash Preferred/i).first()).toBeVisible();

		// 4. Optional refinements ($ amount) + URL hygiene
		await page.getByRole('button', { name: /\+ Refine/i }).click();
		await page.getByLabel('Purchase Amount (optional)').fill('500');
		await expect(page.getByText(/\+\$30\.00/)).toBeVisible();
		expect(page.url()).not.toContain('500');
	});

	test('generic dining choices and purchase estimates stay usable on a small offline screen', async ({ page, context }) => {
		await page.setViewportSize({ width: 320, height: 640 });
		await page.clock.setFixedTime(new Date('2026-12-24T12:00:00'));
		await page.goto('/', { waitUntil: 'networkidle' });
		const amount = page.getByLabel('Purchase Amount (optional)');
		const search = page.getByRole('combobox', { name: /Search category/ });
		const hero = page.getByRole('article', { name: 'Best credit card pick' });
		await expect(amount).toBeVisible();
		await page.getByRole('button', { name: 'Filters' }).click();
		await expect(page.getByLabel('Filter by issuer')).toBeVisible();
		await context.setOffline(true);
		await page.getByRole('button', { name: 'Browse all categories' }).click();
		const directory = page.getByRole('group', { name: 'All spending categories' });
		const categories = JSON.parse(readBuiltTriadFiles().catalogText).categories as { name: string }[];
		const labels = await directory.getByRole('button').allTextContents();
		expect(labels.map((label) => label.trim()).sort()).toEqual(categories.map((c) => c.name).sort());
		await directory.getByRole('button', { name: 'Movie Theaters' }).click();
		await expect(page.getByRole('heading', { name: 'Movie Theaters' })).toBeVisible();
		await page.getByRole('button', { name: 'All Cards' }).click();
		await amount.pressSequentially('42.50');
		await expect(page.getByText(/Choose a category or store/)).toBeVisible();
		await search.fill('sandwich shop');
		await expect(page.getByRole('option').nth(0)).toContainText('Fast Food & Fast Casual');
		await expect(page.getByRole('option').nth(1)).toContainText('Sit-Down Restaurants');
		await search.press('Enter');
		await expect(hero.getByText('+$1.70', { exact: true })).toBeInViewport();
		await expect(hero).toContainText('$0.42 more than #2');
		const names = page.getByRole('link', { name: /^#\d+ Chase Freedom/ });
		expect(await names.count()).toBeGreaterThanOrEqual(2);
		expect(await names.evaluateAll((nodes) => nodes.every((el) =>
			el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight
		))).toBe(true);
		await page.getByRole('button', { name: 'Sit-down', exact: true }).click();
		await expect(page.getByRole('heading', { name: 'Sit-Down Restaurants' })).toBeVisible();
		await expect(amount).toHaveValue('42.50');
		await amount.fill('12.34.56');
		await expect(amount).toHaveAttribute('aria-invalid', 'true');
		await expect(hero).not.toContainText('+$1.70');
		await amount.fill('$1,200.50');
		await expect(hero).toContainText('+$48.02');
		await page.getByRole('button', { name: 'Clear purchase amount' }).click();
		await expect(hero).not.toContainText('+$48.02');
		await expect(hero).toContainText('1 percentage point more than #2');
		await amount.pressSequentially('0.50');
		await expect(hero).toContainText('+$0.02');
		await expect(hero).toContainText('Tied with #2');
		await search.fill('pizza');
		await expect(hero).toHaveCount(0);
		await expect(page.getByRole('option').first()).toContainText('Sit-Down Restaurants');
		await page.getByRole('option', { name: /Pizza Hut/ }).click();
		await expect(page.getByRole('button', { name: 'Sit-down', exact: true })).toHaveCount(0);
		expect(page.url()).not.toMatch(/pizza|sandwich|42\.50|1200|0\.50/i);
		expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toMatch(/pizza|sandwich|42\.50|1200|0\.50/i);
		await context.setOffline(false);
		await page.reload({ waitUntil: 'networkidle' });
		await expect(amount).toHaveValue('');
	});

	test('a museum earns the Citi portal estimate only when booking through the portal', async ({ page }) => {
		await page.setViewportSize({ width: 320, height: 640 });
		await page.clock.setFixedTime(new Date('2026-12-24T12:00:00'));
		await page.goto('/', { waitUntil: 'networkidle' });
		const hero = page.getByRole('article', { name: 'Best credit card pick' });
		await page.getByLabel('Purchase Amount (optional)').fill('42.50');
		await page.getByRole('combobox', { name: /Search category/ }).fill('museum');
		await page.getByRole('option', { name: /Tourist Attractions/ }).first().click();
		await expect(hero).toBeVisible();
		await expect(hero).not.toContainText('Citi Strata Premier');
		await page.getByRole('button', { name: /\+ Refine/ }).click();
		await page.getByRole('button', { name: 'Travel Portal' }).click();
		await expect(hero).toContainText('Citi Strata Premier');
		await expect(hero).toContainText('+$4.25');
		await expect(page.getByText(/each card’s own portal/)).toBeVisible();
		await page.getByRole('button', { name: 'Online', exact: true }).click();
		await expect(hero).not.toContainText('Citi Strata Premier');
	});

	test('gallery controls align and the full Platinum title fits at four columns', async ({ page }) => {
		await page.setViewportSize({ width: 1280, height: 800 });
		await page.goto('/', { waitUntil: 'networkidle' });
		const title = page.getByText('PLATINUM', { exact: true }).first();
		await expect(title).toBeVisible();
		expect(await title.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
		const filters = page.locator('#gallery-filters');
		for (const control of await filters.locator('select, label').all()) {
			await expect(control).toHaveCSS('height', '44px');
		}
		const lastCard = page.locator('section[aria-label="Credit card showcase"] article').last();
		await expect(lastCard.locator('.card-visual-root')).toHaveCount(0);
		await lastCard.scrollIntoViewIfNeeded();
		await expect(lastCard.locator('.card-visual-root')).toBeVisible();
	});

	test('unconditional-first ranking, card-scoped 3-state activation, and ephemeral cap slider', async ({
		page
	}) => {
		await page.goto('/', { waitUntil: 'networkidle' });

		// Select Groceries chip -> Amex Blue Cash Preferred (6% unconditional) beats unactivated rotating cards
		await page.getByRole('group', { name: 'Quick categories' }).getByRole('button', { name: 'Groceries' }).click();
		const hero = page.getByRole('article', { name: 'Best credit card pick' });
		await expect(hero).toContainText('Blue Cash Preferred');
		await expect(hero).toContainText('6.0%');

		// Open Blue Cash Preferred detail sheet & adjust ephemeral cap slider to exhausted ($6,000)
		await hero.getByRole('link', { name: 'Breakdown' }).click();
		const dialog = page.getByRole('dialog');
		await expect(dialog).toBeVisible();
		await expect(dialog.getByText('Temporary — not saved to your device')).toBeVisible();

		const slider = dialog.locator('input[type="range"]').first();
		await slider.fill('6000');
		await slider.dispatchEvent('input');
		await expect(dialog.getByText(/Cap exhausted/i).first()).toBeVisible();

		// Verify ephemeral cap usage is NEVER written to any localStorage key
		const allStorageText = await page.evaluate(() => {
			const entries: string[] = [];
			for (let i = 0; i < localStorage.length; i += 1) {
				const k = localStorage.key(i);
				if (k) entries.push(`${k}=${localStorage.getItem(k) ?? ''}`);
			}
			return entries.join('\n');
		});
		expect(allStorageText).not.toContain('6000');
		expect(allStorageText).not.toContain('ephemeral');

		// Close detail sheet via Escape
		await page.keyboard.press('Escape');
		await expect(dialog).toBeHidden();

		// Test 3-state card-scoped activation on Chase Freedom Flex
		await page.getByRole('button', { name: 'All Cards' }).click();
		await page.getByRole('link', { name: /Chase Freedom Flex/i }).first().click();
		const cffDialog = page.getByRole('dialog');
		await expect(cffDialog).toBeVisible();
		const activationGroup = cffDialog.getByRole('group', { name: /Activation status for/i }).first();
		await activationGroup.getByRole('button', { name: 'Activated ✓' }).click();

		const activationKeys = await page.evaluate(() => {
			const keys: string[] = [];
			for (let i = 0; i < localStorage.length; i += 1) {
				const k = localStorage.key(i);
				if (k && k.startsWith('cardwise:v1:activation:')) {
					keys.push(k.slice('cardwise:v1:activation:'.length));
				}
			}
			return keys;
		});
		expect(activationKeys.some((k) => k.startsWith('chase-freedom-flex:'))).toBe(true);
		expect(activationKeys.some((k) => k.startsWith('chase-freedom-legacy:'))).toBe(false);
	});

	test('empty wallet state and no-eligible-wallet-cards state at Costco in-store', async ({
		page
	}) => {
		await page.goto('/', { waitUntil: 'networkidle' });

		// Enable My Wallet filter toggle with empty wallet
		await page.getByRole('button', { name: /^My Wallet/i }).click();
		await expect(page.getByRole('heading', { name: 'Your wallet is empty' })).toBeVisible();
		await expect(page.getByRole('button', { name: '+ Add Cards to My Wallet' })).toBeVisible();

		// Add ONLY American Express Gold Card to wallet
		await page.getByRole('button', { name: '+ Add Cards to My Wallet' }).click();
		const walletDialog = page.getByRole('dialog');
		await expect(walletDialog).toBeVisible();
		await walletDialog.getByLabel('Filter cards to add to wallet').fill('American Express Gold');
		await walletDialog.getByRole('button', { name: '+ Add' }).first().click();
		await walletDialog.getByRole('button', { name: 'Done' }).click();
		await expect(walletDialog).toBeHidden();

		// Search Costco Wholesale (in-store: Visa only) while My Wallet filter is ON
		const combobox = page.getByRole('combobox', {
			name: /Search category, store, US city, or 4-digit MCC/i
		});
		await combobox.fill('Costco Wholesale');
		await page.getByRole('option', { name: /Costco Wholesale/i }).first().click();

		await expect(
			page.getByRole('heading', { name: 'None of your wallet cards are accepted here' })
		).toBeVisible();
		await expect(page.getByText(/accepts Visa only/i).first()).toBeVisible();

		// One-tap recovery shows eligible Visa cards outside wallet
		await page.getByRole('button', { name: 'Show Eligible Cards Outside My Wallet' }).click();
		await expect(page.getByRole('article', { name: 'Best credit card pick' })).toBeVisible();
	});

	test('offline startup, Service Worker precache hygiene (no /packs/*), and offline Layer 1 & 2 search', async ({
		context,
		page
	}) => {
		const pageErrors: string[] = [];
		page.on('pageerror', (err) => pageErrors.push(err.message));

		await page.goto('/', { waitUntil: 'networkidle' });
		// Wait for Service Worker to register, activate, and claim control
		const swState = await page.evaluate(async () => {
			if (!('serviceWorker' in navigator)) return { supported: false };
			const reg = await navigator.serviceWorker.ready;
			// Ensure controller is attached
			if (!navigator.serviceWorker.controller) {
				await new Promise<void>((resolve) => {
					const timer = setTimeout(resolve, 2500);
					navigator.serviceWorker.addEventListener(
						'controllerchange',
						() => {
							clearTimeout(timer);
							resolve();
						},
						{ once: true }
					);
				});
			}
			const cacheNames = await caches.keys();
			const allUrls: string[] = [];
			for (const name of cacheNames) {
				const c = await caches.open(name);
				const reqs = await c.keys();
				for (const r of reqs) {
					allUrls.push(new URL(r.url).pathname);
				}
			}
			return {
				supported: true,
				active: Boolean(reg.active),
				cacheNames,
				allUrls
			};
		});

		expect(swState.supported).toBe(true);
		expect(swState.active).toBe(true);
		// Prerendered navigation routes precached
		expect(swState.allUrls?.some((u) => u === '/' || u.endsWith('/'))).toBe(true);
		expect(swState.allUrls?.some((u) => u.includes('/card/chase-freedom-flex'))).toBe(true);
		// Optional Layer 3 state packs MUST NEVER be precached
		expect(swState.allUrls?.some((u) => u.includes('/packs/'))).toBe(false);
		// Atomic dataset cache present
		expect(swState.cacheNames?.some((n) => n.startsWith('cardwise-dataset-'))).toBe(true);

		// Go completely offline and verify cold reloads + Layer 1 & Layer 2 searches work!
		await context.setOffline(true);

		await page.reload();
		await expect(page.getByRole('heading', { name: 'Best Card for Any Purchase' })).toBeVisible();

		const combobox = page.getByRole('combobox', {
			name: /Search category, store, US city, or 4-digit MCC/i
		});
		await combobox.fill('Costco');
		await page.getByRole('option', { name: /Costco Wholesale/i }).first().click();
		await expect(page.getByText('✓ Curated')).toBeVisible();

		await combobox.fill("Joe's Pizza Seattle WA");
		await page.getByRole('option').first().click();
		await expect(page.getByText('✦ Inferred')).toBeVisible();

		// Navigate offline to a prerendered card page
		await page.goto('/card/chase-freedom-flex');
		await expect(page.getByRole('heading', { name: 'Chase Freedom Flex' })).toBeVisible();
		expect(pageErrors).toEqual([]);

		await context.setOffline(false);
	});

	test('atomic failed dataset update discards staging cache and preserves working offline dataset', async ({
		browser
	}) => {
		// Block SW in this test context so Playwright context.route() deterministically intercepts
		// every /data/* fetch (Chromium SW process bypasses Playwright route handlers by default).
		const context = await browser.newContext({ serviceWorkers: 'block' });
		const page = await context.newPage();

		try {
			let simulateBrokenUpdate = false;
			await context.route('**/data/**', async (route) => {
				if (!simulateBrokenUpdate) {
					await route.continue();
					return;
				}
				const url = route.request().url();
				if (url.endsWith('/data/manifest.json')) {
					await route.fulfill({
						status: 200,
						contentType: 'application/json',
						body: JSON.stringify({
							schemaVersion: 1,
							datasetVersion: '999999999999',
							compilerVersion: '1.0.0',
							latestVerifiedAt: '2026-12-24',
							artifacts: {
								catalog: {
									file: 'catalog.999999999999.json',
									sha256: 'a'.repeat(64),
									bytes: 1234
								},
								searchIndex: {
									file: 'search-index.999999999999.json',
									sha256: 'b'.repeat(64),
									bytes: 1234
								},
								gazetteer: {
									file: 'gazetteer-us.999999999999.json',
									sha256: 'c'.repeat(64),
									bytes: 1234
								}
							}
						})
					});
					return;
				}
				if (url.endsWith('/data/search-index.999999999999.json')) {
					await route.fulfill({ status: 500, body: 'Internal Server Error' });
					return;
				}
				if (
					url.endsWith('/data/catalog.999999999999.json') ||
					url.endsWith('/data/gazetteer-us.999999999999.json')
				) {
					await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
					return;
				}
				await route.continue();
			});

			await page.goto('/', { waitUntil: 'networkidle' });
			await expect(page.getByText('Ready Offline ✓')).toBeVisible();
			// Wait until initial atomic dataset manifest commit completes
			let initialVersion: string | null = null;
			await expect
				.poll(
					async () => {
						initialVersion = await page.evaluate(async () => {
							const meta = await caches.open('cardwise-dataset-meta');
							const res = await meta.match('/__cardwise_internal__/active-manifest.json');
							if (!res) return null;
							const parsed = (await res.json()) as { datasetVersion: string };
							return parsed.datasetVersion;
						});
						return initialVersion;
					},
					{ timeout: 10000 }
				)
				.toBeTruthy();

			// Flip on partial broken deployment (catalog & gazetteer 200, search-index 500)
			simulateBrokenUpdate = true;

			// Trigger manual atomic update check in Settings Drawer
			await page.getByRole('button', { name: /Open Settings/i }).click();
			const settingsDialog = page.getByRole('dialog');
			await settingsDialog.getByRole('button', { name: 'Check for Dataset Updates' }).click();

			await expect(
				settingsDialog.getByText(new RegExp(`Kept working offline dataset v${initialVersion}`))
			).toBeVisible();

			// Confirm staging cache was cleaned up and active version is unchanged
			const cacheCheck = await page.evaluate(async () => {
				const keys = await caches.keys();
				const meta = await caches.open('cardwise-dataset-meta');
				const res = await meta.match('/__cardwise_internal__/active-manifest.json');
				const parsed = res ? ((await res.json()) as { datasetVersion: string }) : null;
				return {
					hasStaging: keys.some((k) => k.startsWith('cardwise-dataset-staging-')),
					activeVersion: parsed?.datasetVersion ?? null
				};
			});
			expect(cacheCheck.hasStaging).toBe(false);
			expect(cacheCheck.activeVersion).toBe(initialVersion);
		} finally {
			await context.close();
		}
	});

	test('keyboard navigation, focus trap, mobile touch targets >= 44px, reduced motion, and Clear All Local Data', async ({
		page
	}) => {
		await page.emulateMedia({ reducedMotion: 'reduce' });
		await page.setViewportSize({ width: 390, height: 844 });
		await page.goto('/', { waitUntil: 'networkidle' });

		// 1. Reduced motion check
		const transitionDuration = await page
			.getByRole('button', { name: /Open My Wallet/i })
			.evaluate((el) => getComputedStyle(el).transitionDuration);
		expect(transitionDuration === '0s' || transitionDuration === '0.00001s' || Number.parseFloat(transitionDuration) <= 0.001).toBe(true);

		// 2. Touch target >= 44px check across primary mobile controls
		const primaryTargets = [
			page.getByRole('button', { name: /Open My Wallet/i }),
			page.getByRole('button', { name: /Open Settings/i }),
			page.getByRole('group', { name: 'Quick categories' }).getByRole('button').first(),
			page.getByRole('button', { name: /\+ Refine/i }),
			page.getByRole('button', { name: /\+ Wallet/i }).first()
		];
		for (const locator of primaryTargets) {
			const box = await locator.boundingBox();
			expect(box).not.toBeNull();
			expect(box!.height).toBeGreaterThanOrEqual(44);
		}

		// 3. Keyboard autocomplete navigation (ArrowDown + Enter)
		const combobox = page.getByRole('combobox', {
			name: /Search category, store, US city, or 4-digit MCC/i
		});
		await combobox.click();
		await combobox.fill('Dining');
		await page.keyboard.press('ArrowDown');
		await page.keyboard.press('Enter');
		await expect(page.getByRole('article', { name: 'Best credit card pick' })).toBeVisible();

		// 4. Focus trap & Escape restoration in Wallet Drawer
		const walletTrigger = page.getByRole('button', { name: /Open My Wallet/i });
		await walletTrigger.click();
		const walletDialog = page.getByRole('dialog');
		await expect(walletDialog).toBeVisible();

		// Add a card & test Tab stays inside dialog
		await walletDialog.getByRole('button', { name: '+ Add' }).first().click();
		await page.keyboard.press('Tab');
		const focusInsideDialog = await page.evaluate(() => {
			const dlg = document.querySelector('[role="dialog"]');
			return Boolean(dlg && dlg.contains(document.activeElement));
		});
		expect(focusInsideDialog).toBe(true);

		await page.keyboard.press('Escape');
		await expect(walletDialog).toBeHidden();
		await expect(walletTrigger).toBeFocused();

		// 5. Seed dummy IndexedDB & localStorage state, then run single "Clear All Local Data"
		await page.evaluate(async () => {
			await new Promise<void>((resolve) => {
				const req = indexedDB.open('cardwise-state-packs', 1);
				req.onupgradeneeded = () => {
					req.result.createObjectStore('packs');
				};
				req.onsuccess = () => {
					req.result.close();
					resolve();
				};
				req.onerror = () => resolve();
			});
		});

		await page.getByRole('button', { name: /Open Settings/i }).click();
		const settingsDialog = page.getByRole('dialog');
		await settingsDialog.getByRole('button', { name: 'Clear All Local Data' }).click();
		await settingsDialog.getByRole('button', { name: 'Confirm Clear All Data' }).click();

		await expect(
			settingsDialog.getByText(
				'All local wallet data, preferences, and downloaded packs have been cleared.'
			)
		).toBeVisible();

		const afterClear = await page.evaluate(async () => {
			const cardwiseKeys: string[] = [];
			for (let i = 0; i < localStorage.length; i += 1) {
				const k = localStorage.key(i);
				if (k && k.startsWith('cardwise:')) cardwiseKeys.push(k);
			}
			const dbs =
				typeof indexedDB.databases === 'function' ? await indexedDB.databases() : [];
			return {
				cardwiseKeys,
				hasPacksDb: dbs.some((d) => d.name === 'cardwise-state-packs')
			};
		});
		expect(afterClear.cardwiseKeys).toEqual([]);
		expect(afterClear.hasPacksDb).toBe(false);
	});

	test('atomic update rejects "{}" search index even with matching SHA-256 and preserves working offline dataset', async ({
		browser
	}) => {
		const built = readBuiltTriadFiles();
		const nextVersion = '888888888888';

		const nextCatalogObj = JSON.parse(built.catalogText) as {
			buildMeta: { datasetVersion: string };
		};
		nextCatalogObj.buildMeta.datasetVersion = nextVersion;
		const nextCatalogText = JSON.stringify(nextCatalogObj);

		const nextGazetteerObj = JSON.parse(built.gazetteerText) as { datasetVersion: string };
		nextGazetteerObj.datasetVersion = nextVersion;
		const nextGazetteerText = JSON.stringify(nextGazetteerObj);

		const brokenSearchIndexText = '{}';

		const context = await browser.newContext({ serviceWorkers: 'block' });
		const page = await context.newPage();

		try {
			let serveBrokenIndex = false;
			await context.route('**/data/**', async (route) => {
				if (!serveBrokenIndex) {
					await route.continue();
					return;
				}
				const url = route.request().url();
				if (url.endsWith('/data/manifest.json')) {
					await route.fulfill({
						status: 200,
						contentType: 'application/json',
						body: JSON.stringify({
							schemaVersion: 1,
							datasetVersion: nextVersion,
							compilerVersion: built.manifest.compilerVersion,
							latestVerifiedAt: built.manifest.latestVerifiedAt,
							artifacts: {
								catalog: {
									file: `catalog.${nextVersion}.json`,
									sha256: sha256Text(nextCatalogText),
									bytes: Buffer.byteLength(nextCatalogText, 'utf-8')
								},
								searchIndex: {
									file: `search-index.${nextVersion}.json`,
									sha256: sha256Text(brokenSearchIndexText),
									bytes: Buffer.byteLength(brokenSearchIndexText, 'utf-8')
								},
								gazetteer: {
									file: `gazetteer-us.${nextVersion}.json`,
									sha256: sha256Text(nextGazetteerText),
									bytes: Buffer.byteLength(nextGazetteerText, 'utf-8')
								}
							}
						})
					});
					return;
				}
				if (url.endsWith(`/data/catalog.${nextVersion}.json`)) {
					await route.fulfill({ status: 200, contentType: 'application/json', body: nextCatalogText });
					return;
				}
				if (url.endsWith(`/data/search-index.${nextVersion}.json`)) {
					await route.fulfill({
						status: 200,
						contentType: 'application/json',
						body: brokenSearchIndexText
					});
					return;
				}
				if (url.endsWith(`/data/gazetteer-us.${nextVersion}.json`)) {
					await route.fulfill({ status: 200, contentType: 'application/json', body: nextGazetteerText });
					return;
				}
				await route.continue();
			});

			await page.goto('/', { waitUntil: 'networkidle' });
			await expect(page.getByText('Ready Offline ✓')).toBeVisible();

			serveBrokenIndex = true;
			await page.getByRole('button', { name: /Open Settings/i }).click();
			const settingsDialog = page.getByRole('dialog');
			await settingsDialog.getByRole('button', { name: 'Check for Dataset Updates' }).click();

			await expect(
				settingsDialog.getByText(
					new RegExp(`Kept working offline dataset v${built.manifest.datasetVersion}`)
				)
			).toBeVisible();

			const cacheCheck = await page.evaluate(async () => {
				const keys = await caches.keys();
				const meta = await caches.open('cardwise-dataset-meta');
				const res = await meta.match('/__cardwise_internal__/active-manifest.json');
				const parsed = res ? ((await res.json()) as { datasetVersion: string }) : null;
				return {
					hasStaging: keys.some((k) => k.startsWith('cardwise-dataset-staging-')),
					activeVersion: parsed?.datasetVersion ?? null
				};
			});
			expect(cacheCheck.hasStaging).toBe(false);
			expect(cacheCheck.activeVersion).toBe(built.manifest.datasetVersion);
		} finally {
			await context.close();
		}
	});

	test('updated verified dataset stays active across Home and standalone /card/[slug] without rolling back to prerendered data', async ({
		browser
	}) => {
		const built = readBuiltTriadFiles();
		const updatedVersion = '777777777777';

		const updatedCatalogObj = JSON.parse(built.catalogText) as {
			buildMeta: { datasetVersion: string };
			cards: Array<{ id: string; annualFeeUsd: number }>;
		};
		updatedCatalogObj.buildMeta.datasetVersion = updatedVersion;
		const cffCard = updatedCatalogObj.cards.find((c) => c.id === 'chase-freedom-flex');
		if (!cffCard) throw new Error('Expected chase-freedom-flex in catalog');
		cffCard.annualFeeUsd = 123;
		const updatedCatalogText = JSON.stringify(updatedCatalogObj);

		const updatedGazetteerObj = JSON.parse(built.gazetteerText) as { datasetVersion: string };
		updatedGazetteerObj.datasetVersion = updatedVersion;
		const updatedGazetteerText = JSON.stringify(updatedGazetteerObj);

		const context = await browser.newContext({ serviceWorkers: 'block' });
		const page = await context.newPage();

		try {
			let serveUpdated = false;
			await context.route('**/data/**', async (route) => {
				if (!serveUpdated) {
					await route.continue();
					return;
				}
				const url = route.request().url();
				if (url.endsWith('/data/manifest.json')) {
					await route.fulfill({
						status: 200,
						contentType: 'application/json',
						body: JSON.stringify({
							schemaVersion: 1,
							datasetVersion: updatedVersion,
							compilerVersion: built.manifest.compilerVersion,
							latestVerifiedAt: built.manifest.latestVerifiedAt,
							artifacts: {
								catalog: {
									file: `catalog.${updatedVersion}.json`,
									sha256: sha256Text(updatedCatalogText),
									bytes: Buffer.byteLength(updatedCatalogText, 'utf-8')
								},
								searchIndex: {
									file: `search-index.${updatedVersion}.json`,
									sha256: sha256Text(built.searchIndexText),
									bytes: Buffer.byteLength(built.searchIndexText, 'utf-8')
								},
								gazetteer: {
									file: `gazetteer-us.${updatedVersion}.json`,
									sha256: sha256Text(updatedGazetteerText),
									bytes: Buffer.byteLength(updatedGazetteerText, 'utf-8')
								}
							}
						})
					});
					return;
				}
				if (url.endsWith(`/data/catalog.${updatedVersion}.json`)) {
					await route.fulfill({ status: 200, contentType: 'application/json', body: updatedCatalogText });
					return;
				}
				if (url.endsWith(`/data/search-index.${updatedVersion}.json`)) {
					await route.fulfill({ status: 200, contentType: 'application/json', body: built.searchIndexText });
					return;
				}
				if (url.endsWith(`/data/gazetteer-us.${updatedVersion}.json`)) {
					await route.fulfill({ status: 200, contentType: 'application/json', body: updatedGazetteerText });
					return;
				}
				await route.continue();
			});

			await page.goto('/', { waitUntil: 'networkidle' });
			await expect(page.getByText('Ready Offline ✓')).toBeVisible();

			// Trigger atomic update to v777777777777 (where Freedom Flex has synthetic $123/yr fee)
			serveUpdated = true;
			await page.getByRole('button', { name: /Open Settings/i }).click();
			const settingsDialog = page.getByRole('dialog');
			await settingsDialog.getByRole('button', { name: 'Check for Dataset Updates' }).click();
			await expect(
				settingsDialog.getByText(`Verified and activated dataset v${updatedVersion} atomically.`)
			).toBeVisible();
			await page.keyboard.press('Escape');

			// 1. Home page shows updated catalog ($123/yr)
			const cffArticle = page.locator('article', { hasText: 'Chase Freedom Flex' }).first();
			await expect(cffArticle).toContainText('$123/yr');

			// 2. Standalone /card/chase-freedom-flex route ALSO uses updated dataset (not prerendered $0!)
			await page.goto('/card/chase-freedom-flex', { waitUntil: 'networkidle' });
			await expect(page.getByText(`v${updatedVersion}`, { exact: true })).toBeVisible();
			await expect(page.getByText('$123', { exact: true })).toBeVisible();

			// 3. Returning to Home via client navigation must NOT roll back to prerendered data
			await page.getByRole('link', { name: /Back to all cards/i }).click();
			await expect(page.locator('article', { hasText: 'Chase Freedom Flex' }).first()).toContainText(
				'$123/yr'
			);
			await expect(page.getByText(`Catalog v${updatedVersion}`)).toBeVisible();
		} finally {
			await context.close();
		}
	});

	test('Cash+ quarterly choices and calendar-bound cap overrides expire on quarter rollover while still-active cap periods persist', async ({
		page
	}) => {
		// Install deterministic browser clock on the last minutes of Q4 2026
		await page.clock.install({ time: new Date('2026-12-31T23:55:00') });
		await page.goto('/', { waitUntil: 'networkidle' });

		// 1. Open U.S. Bank Cash+ detail sheet: select Home Utilities (5%) AND exhaust its $2,000 Q4 cap
		await page.getByRole('link', { name: /U\.S\. Bank Cash\+/i }).first().click();
		const dialog = page.getByRole('dialog');
		await expect(dialog).toBeVisible();
		await expect(dialog.getByText('Q4 2026').first()).toBeVisible();
		await dialog.getByRole('button', { name: /Home Utilities \(5% Choice\)/i }).click();

		const cashPlusSlider = dialog.locator('input[type="range"]').first();
		await cashPlusSlider.fill('2000');
		await cashPlusSlider.dispatchEvent('input');
		await expect(dialog.getByText(/Cap exhausted/i).first()).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(dialog).toBeHidden();

		// 2. Also exhaust Citi Custom Cash's billing-cycle cap ($500) — legacy card, non-calendar-bound, should survive rollover
		await page.getByLabel('Legacy').check();
		await page.getByRole('link', { name: /Citi Custom Cash/i }).first().click();
		const cccDialog = page.getByRole('dialog');
		await expect(cccDialog).toBeVisible();
		const cccSlider = cccDialog.locator('input[type="range"]').first();
		await cccSlider.fill('500');
		await cccSlider.dispatchEvent('input');
		await expect(cccDialog.getByText(/Cap exhausted/i).first()).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(cccDialog).toBeHidden();

		// Confirm Cash+ preference is stored strictly under isolated quarterly key 2026-Q4 (not persistent choice key)
		const storedQ4 = await page.evaluate(() => ({
			q4: JSON.parse(
				localStorage.getItem('cardwise:v1:choice-period:us-bank-cash-plus:2026-Q4') ?? '[]'
			) as string[],
			persistent: localStorage.getItem('cardwise:v1:choice:us-bank-cash-plus')
		}));
		expect(storedQ4.q4).toContain('cp-utilities');
		expect(storedQ4.persistent).toBeNull();

		// Search Home Utilities on Dec 31: Cash+ Q4 cap is exhausted so it cannot win at 5.0%
		const combobox = page.getByRole('combobox', {
			name: /Search category, store, US city, or 4-digit MCC/i
		});
		await combobox.fill('utilities');
		await page.getByRole('option', { name: /Home Utilities/i }).first().click();
		const hero = page.getByRole('article', { name: 'Best credit card pick' });
		await expect(hero).not.toContainText('U.S. Bank Cash+');

		// 3. Simulate suspended mobile tab crossing midnight into Q1 2027 (2027-01-01) and resuming
		await page.clock.setFixedTime(new Date('2027-01-01T00:10:00'));
		await page.evaluate(() => {
			document.dispatchEvent(new Event('visibilitychange'));
			window.dispatchEvent(new Event('focus'));
		});

		// Open Cash+ -> Q4 2026 choices expired AND Q4 2026 $2,000 cap override expired (slider back at $0!)
		await page.getByRole('button', { name: /Other eligible cards/i }).click();
		await page.getByRole('link', { name: /U\.S\. Bank Cash\+/i }).first().click();
		const q1Dialog = page.getByRole('dialog');
		await expect(q1Dialog.getByText(/Your Q4 2026 category selections expired/i)).toBeVisible();
		await expect(q1Dialog.locator('input[type="range"]').first()).toHaveValue('0');

		// Explicit one-tap reconfirmation restores full 5.0% for Q1 2027 (December exhaustion did NOT carry over)
		await q1Dialog.getByRole('button', { name: /Reconfirm Q4 2026 choices for Q1 2027/i }).click();
		await page.keyboard.press('Escape');
		await expect(hero).toContainText('U.S. Bank Cash+');
		await expect(hero).toContainText('5.0%');

		// Verify Citi Custom Cash's billing-cycle override survived the calendar rollover
		await page.getByRole('button', { name: 'All Cards' }).click();
		await page.getByRole('link', { name: /Citi Custom Cash/i }).first().click();
		const cccAfterJan1 = page.getByRole('dialog');
		await expect(cccAfterJan1.locator('input[type="range"]').first()).toHaveValue('500');
		await page.keyboard.press('Escape');

		// 4. Mid-year quarter rollover (2027-03-31 -> 2027-04-01):
		//    Exhaust Cash+ Q1 quarterly cap ($2,000) AND Amex BCP 2027 annual cap ($6,000);
		//    after crossing into Q2 2027, Cash+ quarterly cap expires while BCP annual cap stays active!
		await page.clock.setFixedTime(new Date('2027-03-31T23:55:00'));
		await page.evaluate(() => {
			document.dispatchEvent(new Event('visibilitychange'));
		});

		await page.getByRole('link', { name: /U\.S\. Bank Cash\+/i }).first().click();
		const q1EndCashPlus = page.getByRole('dialog');
		await q1EndCashPlus.locator('input[type="range"]').first().fill('2000');
		await q1EndCashPlus.locator('input[type="range"]').first().dispatchEvent('input');
		await page.keyboard.press('Escape');

		await page.getByRole('link', { name: /Blue Cash Preferred/i }).first().click();
		const bcpDialog = page.getByRole('dialog');
		await bcpDialog.locator('input[type="range"]').first().fill('6000');
		await bcpDialog.locator('input[type="range"]').first().dispatchEvent('input');
		await page.keyboard.press('Escape');

		// Cross into Q2 2027 (2027-04-01) within the same calendar year 2027
		await page.clock.setFixedTime(new Date('2027-04-01T00:10:00'));
		await page.evaluate(() => {
			document.dispatchEvent(new Event('visibilitychange'));
		});

		// Cash+ quarterly cap expired back to $0
		await page.getByRole('link', { name: /U\.S\. Bank Cash\+/i }).first().click();
		await expect(page.getByRole('dialog').locator('input[type="range"]').first()).toHaveValue('0');
		await page.keyboard.press('Escape');

		// Amex Blue Cash Preferred annual 2027 cap remains active at $6,000
		await page.getByRole('link', { name: /Blue Cash Preferred/i }).first().click();
		await expect(page.getByRole('dialog').locator('input[type="range"]').first()).toHaveValue('6000');
		await page.keyboard.press('Escape');
	});
});
