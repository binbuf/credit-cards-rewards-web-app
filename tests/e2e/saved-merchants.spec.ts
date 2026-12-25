import { expect, test, type Page } from '@playwright/test';

async function dumpAllCardwiseStorage(page: Page): Promise<Record<string, string>> {
	return page.evaluate(() => {
		const out: Record<string, string> = {};
		for (let i = 0; i < localStorage.length; i += 1) {
			const k = localStorage.key(i);
			if (k && k.startsWith('cardwise:')) {
				out[k] = localStorage.getItem(k) ?? '';
			}
		}
		return out;
	});
}

test.describe('Phase 5 Opt-In Local Saved Merchants & Merchant Exceptions E2E', () => {
	test('supports opt-in Remember on this device without auto-saving, persists across reloads, updates badge immediately on Settings deletion, and shows WinCo/Meijer merchant exceptions', async ({
		page
	}) => {
		await page.goto('/', { waitUntil: 'networkidle' });

		const combobox = page.getByRole('combobox', {
			name: /Search category, store, US city, or 4-digit MCC/i
		});

		// 1. Opaque local business -> Category Unknown -> manually pick Sit-Down Restaurants
		await combobox.fill('The Copper Kettle');
		await page.keyboard.press('Enter');
		await expect(page.getByText('? Category Unknown')).toBeVisible();

		await page.getByRole('button', { name: 'Pick Category' }).click();
		await page.getByLabel('Choose exact spending category').fill('Sit-Down');
		await page.getByRole('button', { name: 'Sit-Down Restaurants' }).click();
		await expect(page.getByText(/→ Sit-Down Restaurants/)).toBeVisible();

		// Hard privacy invariant: picking a category does NOT auto-save to localStorage
		const beforeSaveDump = JSON.stringify(await dumpAllCardwiseStorage(page));
		expect(beforeSaveDump).not.toContain('the copper kettle');

		// 2. Explicitly opt in via "Remember on this device"
		await page.getByRole('button', { name: 'Remember on this device' }).click();
		await expect(page.getByText('✓ Saved on Device')).toBeVisible();
		await expect(page.getByRole('button', { name: /Saved on device ✓ · Forget/i })).toBeVisible();

		// 3. Reload page -> searching "The Copper Kettle" resolves immediately to Sit-Down Restaurants!
		await page.reload({ waitUntil: 'networkidle' });
		await combobox.fill('The Copper Kettle');
		await page.getByRole('option', { name: /The Copper Kettle/i }).first().click();
		await expect(page.getByText('✓ Saved on Device')).toBeVisible();
		await expect(page.getByText(/→ Sit-Down Restaurants/)).toBeVisible();

		// 4. Delete via Settings Drawer -> active Saved on Device badge clears immediately!
		await page.getByRole('button', { name: /Open Settings/i }).click();
		const dialog = page.getByRole('dialog');
		await expect(dialog.getByText('Saved Local Merchants (1)')).toBeVisible();
		await expect(dialog.getByText('The Copper Kettle')).toBeVisible();
		await dialog.getByRole('button', { name: 'Delete' }).click();
		await expect(dialog.getByText('Saved Local Merchants (0)')).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(dialog).toBeHidden();

		await expect(page.getByText('✓ Saved on Device')).toBeHidden();
		await expect(page.getByRole('button', { name: 'Remember on this device' })).toBeVisible();

		// 5. Merchant-specific exceptions: WinCo Foods (debit/cash only) & Meijer (Amex exclusion disclosure)
		await combobox.fill('WinCo Foods');
		await page.getByRole('option', { name: /WinCo Foods/i }).first().click();
		await expect(
			page.getByText(/WinCo Foods does not accept credit cards in-store/i).first()
		).toBeVisible();

		await combobox.fill('Meijer');
		await page.getByRole('option', { name: /^Meijer/i }).first().click();
		await expect(
			page.getByText(/American Express excludes superstores like Meijer/i).first()
		).toBeVisible();
	});

	test('isolates independent storage keys so overlapping/paused cross-tab writes and deletions never resurrect deleted private data', async ({
		browser
	}) => {
		const context = await browser.newContext();
		const tab1 = await context.newPage();
		const tab2 = await context.newPage();

		try {
			await tab1.goto('/', { waitUntil: 'networkidle' });
			const combobox1 = tab1.getByRole('combobox', {
				name: /Search category, store, US city, or 4-digit MCC/i
			});

			// Save two local merchants in Tab 1
			for (const merchantName of ['The Copper Kettle', 'The Green Door']) {
				await combobox1.fill(merchantName);
				await tab1.keyboard.press('Enter');
				await tab1.getByRole('button', { name: 'Pick Category' }).click();
				await tab1.getByLabel('Choose exact spending category').fill('Sit-Down');
				await tab1.getByRole('button', { name: 'Sit-Down Restaurants' }).click();
				await tab1.getByRole('button', { name: 'Remember on this device' }).click();
				await expect(tab1.getByText('✓ Saved on Device')).toBeVisible();
			}

			// Open Tab 2 while both merchants are saved
			await tab2.goto('/', { waitUntil: 'networkidle' });
			await tab2.getByRole('button', { name: /Open Settings/i }).click();
			const dialog2 = tab2.getByRole('dialog');
			await expect(dialog2.getByText('Saved Local Merchants (2)')).toBeVisible();

			// Simulate overlapping concurrent write: pause Tab 2's theme setItem call before it commits
			await tab2.evaluate(() => {
				const origSetItem = Storage.prototype.setItem;
				const pending: Array<{ key: string; value: string }> = [];
				(window as unknown as Record<string, unknown>).__pendingWrites = pending;
				(window as unknown as Record<string, unknown>).__flushPendingWrites = () => {
					Storage.prototype.setItem = origSetItem;
					for (const op of pending) {
						origSetItem.call(localStorage, op.key, op.value);
					}
					return pending.map((op) => op.key);
				};
				Storage.prototype.setItem = function (key: string, value: string) {
					if (key.startsWith('cardwise:')) {
						pending.push({ key, value });
						return;
					}
					return origSetItem.call(this, key, value);
				};
			});

			// Start theme update in Tab 2 (paused before commit!)
			await dialog2.getByRole('button', { name: 'dark', exact: true }).click();

			// While Tab 2's theme write is paused, delete "The Copper Kettle" in Tab 1
			await tab1.getByRole('button', { name: /Open Settings/i }).click();
			const dialog1 = tab1.getByRole('dialog');
			await expect(dialog1.getByText('Saved Local Merchants (2)')).toBeVisible();
			await dialog1.getByRole('button', { name: 'Delete' }).first().click();
			await expect(dialog1.getByText('Saved Local Merchants (1)')).toBeVisible();

			// Now let Tab 2's paused theme write finish committing!
			const flushedKeys = await tab2.evaluate(() =>
				(window as unknown as { __flushPendingWrites: () => string[] }).__flushPendingWrites()
			);
			// Theme write MUST ONLY touch the isolated theme key — never saved merchants or prefs!
			expect(flushedKeys).toEqual(['cardwise:v1:theme']);

			const afterOverlapIndividual = JSON.stringify(await dumpAllCardwiseStorage(tab2));
			expect(afterOverlapIndividual).not.toContain('the copper kettle');
			expect(afterOverlapIndividual).toContain('the green door');

			// Scenario B: Clear All Local Data in Tab 1 + theme change in Tab 2 -> ZERO deleted data resurrects!
			await dialog1.getByRole('button', { name: 'Clear All Local Data' }).click();
			await dialog1.getByRole('button', { name: 'Confirm Clear All Data' }).click();
			await expect(dialog1.getByText('Saved Local Merchants (0)')).toBeVisible();

			await dialog2.getByRole('button', { name: 'light', exact: true }).click();
			await expect(dialog2.getByText('Saved Local Merchants (0)')).toBeVisible();

			const afterFullReset = JSON.stringify(await dumpAllCardwiseStorage(tab2));
			expect(afterFullReset).not.toContain('the copper kettle');
			expect(afterFullReset).not.toContain('the green door');
		} finally {
			await context.close();
		}
	});

	test('handles QuotaExceededError explicitly on both save and delete so UI always reflects actual storage state', async ({
		page
	}) => {
		await page.goto('/', { waitUntil: 'networkidle' });

		const combobox = page.getByRole('combobox', {
			name: /Search category, store, US city, or 4-digit MCC/i
		});
		await combobox.fill('The Copper Kettle');
		await page.keyboard.press('Enter');
		await page.getByRole('button', { name: 'Pick Category' }).click();
		await page.getByLabel('Choose exact spending category').fill('Sit-Down');
		await page.getByRole('button', { name: 'Sit-Down Restaurants' }).click();

		// 1. Simulate QuotaExceededError during save -> must NOT report "Saved on Device"
		await page.evaluate(() => {
			const origSetItem = Storage.prototype.setItem;
			(window as unknown as Record<string, unknown>).__restoreSetItem = () => {
				Storage.prototype.setItem = origSetItem;
			};
			Storage.prototype.setItem = function () {
				throw new DOMException('Simulated quota exceeded', 'QuotaExceededError');
			};
		});

		await page.getByRole('button', { name: 'Remember on this device' }).click();
		await expect(page.getByText('✓ Saved on Device')).toBeHidden();
		await expect(page.getByRole('button', { name: 'Remember on this device' })).toBeVisible();
		await expect(page.getByRole('alert')).toContainText(/storage quota is full/i);
		expect(JSON.stringify(await dumpAllCardwiseStorage(page))).not.toContain('the copper kettle');

		// 2. Restore setItem, save cleanly, then simulate QuotaExceededError during delete (including legacy blob)
		await page.evaluate(() => {
			(window as unknown as { __restoreSetItem: () => void }).__restoreSetItem();
		});
		await page.getByRole('button', { name: 'Remember on this device' }).click();
		await expect(page.getByText('✓ Saved on Device')).toBeVisible();

		await page.getByRole('button', { name: /Open Settings/i }).click();
		const dialog = page.getByRole('dialog');
		await expect(dialog.getByText('Saved Local Merchants (1)')).toBeVisible();

		// Fail removeItem to simulate a failed storage deletion -> UI MUST keep showing (1) and surface error!
		await page.evaluate(() => {
			const origRemoveItem = Storage.prototype.removeItem;
			(window as unknown as Record<string, unknown>).__restoreRemoveItem = () => {
				Storage.prototype.removeItem = origRemoveItem;
			};
			Storage.prototype.removeItem = function () {
				throw new DOMException('Simulated quota error on delete', 'QuotaExceededError');
			};
		});

		await dialog.getByRole('button', { name: 'Delete' }).click();
		await expect(dialog.getByRole('alert')).toContainText(/storage quota is full/i);
		await expect(dialog.getByText('Saved Local Merchants (1)')).toBeVisible();
		await expect(dialog.getByText('The Copper Kettle')).toBeVisible();
		expect(JSON.stringify(await dumpAllCardwiseStorage(page))).toContain('the copper kettle');

		// Restore removeItem -> deletion now succeeds honestly
		await page.evaluate(() => {
			(window as unknown as { __restoreRemoveItem: () => void }).__restoreRemoveItem();
		});
		await dialog.getByRole('button', { name: 'Delete' }).click();
		await expect(dialog.getByText('Saved Local Merchants (0)')).toBeVisible();
		expect(JSON.stringify(await dumpAllCardwiseStorage(page))).not.toContain('the copper kettle');
	});

	test('paused valuation change in second tab after Clear All Local Data never resurrects deleted wallet cards', async ({
		browser
	}) => {
		const context = await browser.newContext();
		const tab1 = await context.newPage();
		const tab2 = await context.newPage();

		try {
			await tab1.goto('/', { waitUntil: 'networkidle' });

			// 1. Add American Express Gold Card to wallet in Tab 1
			await tab1.getByRole('button', { name: /Open My Wallet/i }).click();
			const walletDialog = tab1.getByRole('dialog');
			await walletDialog.getByLabel('Filter cards to add to wallet').fill('American Express Gold');
			await walletDialog.getByRole('button', { name: '+ Add' }).first().click();
			await walletDialog.getByRole('button', { name: 'Done' }).click();
			await expect(tab1.getByRole('button', { name: /Wallet 1, Open My Wallet/i })).toBeVisible();

			// 2. Open Tab 2 while wallet card exists, open Settings, and pause setItem
			await tab2.goto('/', { waitUntil: 'networkidle' });
			await expect(tab2.getByRole('button', { name: /Wallet 1, Open My Wallet/i })).toBeVisible();
			await tab2.getByRole('button', { name: /Open Settings/i }).click();
			const dialog2 = tab2.getByRole('dialog');

			await tab2.evaluate(() => {
				const origSetItem = Storage.prototype.setItem;
				const pending: Array<{ key: string; value: string }> = [];
				(window as unknown as Record<string, unknown>).__flushPendingWrites = () => {
					Storage.prototype.setItem = origSetItem;
					for (const op of pending) {
						origSetItem.call(localStorage, op.key, op.value);
					}
					return pending.map((op) => op.key);
				};
				Storage.prototype.setItem = function (key: string, value: string) {
					if (key.startsWith('cardwise:')) {
						pending.push({ key, value });
						return;
					}
					return origSetItem.call(this, key, value);
				};
			});

			// 3. Initiate valuation mode change in Tab 2 (paused before committing to storage)
			await dialog2.getByRole('button', { name: 'Travel Value Preset' }).click();

			// 4. Run Clear All Local Data in Tab 1 while Tab 2's valuation write is paused
			await tab1.getByRole('button', { name: /Open Settings/i }).click();
			const dialog1 = tab1.getByRole('dialog');
			await dialog1.getByRole('button', { name: 'Clear All Local Data' }).click();
			await dialog1.getByRole('button', { name: 'Confirm Clear All Data' }).click();
			await expect(tab1.getByRole('button', { name: /Wallet 0, Open My Wallet/i })).toBeVisible();

			// 5. Resume Tab 2's paused valuation write -> MUST NOT resurrect wallet card!
			const flushedKeys = await tab2.evaluate(() =>
				(window as unknown as { __flushPendingWrites: () => string[] }).__flushPendingWrites()
			);
			expect(flushedKeys).toEqual(['cardwise:v1:valuation-mode']);

			const storageAfter = await dumpAllCardwiseStorage(tab2);
			expect(Object.keys(storageAfter)).toEqual(['cardwise:v1:valuation-mode']);
			expect(JSON.stringify(storageAfter)).not.toContain('amex-gold');

			// Reload Tab 2 to verify wallet remains completely empty while valuation mode persisted
			await tab2.reload({ waitUntil: 'networkidle' });
			await expect(tab2.getByRole('button', { name: /Wallet 0, Open My Wallet/i })).toBeVisible();
		} finally {
			await context.close();
		}
	});

	test('migrates legacy cardwise:v1:prefs without losing saved merchants, theme, or wallet on valuation change and preserves legacy blob if migration fails', async ({
		browser
	}) => {
		// Part A: Successful verified migration preserves every legacy preference across valuation changes
		const contextA = await browser.newContext();
		const pageA = await contextA.newPage();

		try {
			await pageA.goto('/', { waitUntil: 'networkidle' });
			await pageA.evaluate(() => {
				localStorage.clear();
				localStorage.setItem(
					'cardwise:v1:prefs',
					JSON.stringify({
						schemaVersion: 1,
						walletCardIds: ['chase-freedom-flex'],
						walletOnlyDefault: false,
						valuationMode: 'cash',
						customCppByCurrency: {},
						chosenCategoriesByCard: {},
						chosenCategoriesByCardPeriod: {},
						rotationActivationByPeriod: {},
						savedMerchantCategories: {
							'the copper kettle': {
								label: 'The Copper Kettle',
								categoryId: 'dining.restaurants',
								savedAt: '2026-12-20'
							}
						},
						theme: 'dark'
					})
				);
			});

			await pageA.reload({ waitUntil: 'networkidle' });

			// Legacy dark theme and wallet card loaded immediately
			await expect(pageA.locator('html')).toHaveClass(/\bdark\b/);
			await expect(pageA.getByRole('button', { name: /Wallet 1, Open My Wallet/i })).toBeVisible();

			// Open Settings and change valuation mode to Travel
			await pageA.getByRole('button', { name: /Open Settings/i }).click();
			const dialogA = pageA.getByRole('dialog');
			await expect(dialogA.getByText('Saved Local Merchants (1)')).toBeVisible();
			await expect(dialogA.getByText('The Copper Kettle')).toBeVisible();

			await dialogA.getByRole('button', { name: 'Travel Value Preset' }).click();

			// Saved merchant, dark theme, and wallet card MUST all remain intact!
			await expect(dialogA.getByText('Saved Local Merchants (1)')).toBeVisible();
			await expect(dialogA.getByText('The Copper Kettle')).toBeVisible();
			await expect(dialogA.getByRole('button', { name: 'dark', exact: true })).toHaveAttribute(
				'aria-pressed',
				'true'
			);
			await expect(pageA.locator('html')).toHaveClass(/\bdark\b/);

			// Verify legacy monolithic key was cleanly removed ONLY after isolated keys were verified
			const storageA = await dumpAllCardwiseStorage(pageA);
			expect(storageA['cardwise:v1:prefs']).toBeUndefined();
			expect(storageA['cardwise:v1:theme']).toBe('dark');
			expect(storageA['cardwise:v1:valuation-mode']).toBe('travel');
			expect(storageA['cardwise:v1:wallet-card:chase-freedom-flex']).toBe('1');
			expect(storageA['cardwise:v1:saved-merchant:the copper kettle']).toContain('The Copper Kettle');

			// Reload and verify everything still loads cleanly
			await pageA.reload({ waitUntil: 'networkidle' });
			await expect(pageA.locator('html')).toHaveClass(/\bdark\b/);
			await expect(pageA.getByRole('button', { name: /Wallet 1, Open My Wallet/i })).toBeVisible();
			await pageA.getByRole('button', { name: /Open Settings/i }).click();
			await expect(pageA.getByRole('dialog').getByText('Saved Local Merchants (1)')).toBeVisible();
		} finally {
			await contextA.close();
		}

		// Part B: If migration fails mid-way (e.g., QuotaExceededError), legacy blob MUST NOT be deleted
		const contextB = await browser.newContext();
		const pageB = await contextB.newPage();

		try {
			await pageB.addInitScript(() => {
				if (!localStorage.getItem('cardwise:v1:prefs')) {
					localStorage.setItem(
						'cardwise:v1:prefs',
						JSON.stringify({
							schemaVersion: 1,
							walletCardIds: ['chase-freedom-flex'],
							walletOnlyDefault: false,
							valuationMode: 'cash',
							customCppByCurrency: {},
							chosenCategoriesByCard: {},
							chosenCategoriesByCardPeriod: {},
							rotationActivationByPeriod: {},
							savedMerchantCategories: {
								'the copper kettle': {
									label: 'The Copper Kettle',
									categoryId: 'dining.restaurants',
									savedAt: '2026-12-20'
								}
							},
							theme: 'dark'
						})
					);
				}
				const origSetItem = Storage.prototype.setItem;
				Storage.prototype.setItem = function (key: string, value: string) {
					if (key.startsWith('cardwise:v1:saved-merchant:')) {
						throw new DOMException('Simulated quota full during migration', 'QuotaExceededError');
					}
					return origSetItem.call(this, key, value);
				};
			});

			await pageB.goto('/', { waitUntil: 'networkidle' });

			// Legacy blob MUST remain intact because saved-merchant migration threw QuotaExceededError
			const storageB = await dumpAllCardwiseStorage(pageB);
			expect(storageB['cardwise:v1:prefs']).toContain('The Copper Kettle');

			// All preferences still work cleanly from fallback composition
			await expect(pageB.locator('html')).toHaveClass(/\bdark\b/);
			await pageB.getByRole('button', { name: /Open Settings/i }).click();
			const dialogB = pageB.getByRole('dialog');
			await expect(dialogB.getByText('Saved Local Merchants (1)')).toBeVisible();
			await expect(dialogB.getByText('The Copper Kettle')).toBeVisible();
		} finally {
			await contextB.close();
		}
	});

	test('handles blocked browser storage gracefully without uncaught errors, warns visibly, keeps in-memory controls usable, and reports Clear All Local Data failure explicitly', async ({
		browser
	}) => {
		const context = await browser.newContext({ serviceWorkers: 'block' });
		const page = await context.newPage();
		const pageErrors: string[] = [];
		page.on('pageerror', (err) => pageErrors.push(err.message));

		try {
			await page.addInitScript(() => {
				Object.defineProperty(window, 'localStorage', {
					configurable: true,
					get() {
						throw new DOMException('Access to localStorage is denied', 'SecurityError');
					}
				});
				Object.defineProperty(window, 'indexedDB', {
					configurable: true,
					get() {
						throw new DOMException('Access to indexedDB is denied', 'SecurityError');
					}
				});
			});

			await page.goto('/', { waitUntil: 'networkidle' });

			// 1. Zero uncaught errors & visible storage-blocked warning banner
			expect(pageErrors).toEqual([]);
			await expect(page.getByRole('alert').first()).toContainText(/Browser storage is blocked/i);

			// 2. In-memory wallet & settings controls remain usable for the session
			await page.getByRole('button', { name: /Open My Wallet/i }).click();
			const walletDialog = page.getByRole('dialog');
			await walletDialog.getByLabel('Filter cards to add to wallet').fill('American Express Gold');
			await walletDialog.getByRole('button', { name: '+ Add' }).first().click();
			await walletDialog.getByRole('button', { name: 'Done' }).click();
			await expect(page.getByRole('button', { name: /Wallet 1, Open My Wallet/i })).toBeVisible();

			// Theme & valuation work in memory
			await page.getByRole('button', { name: /Open Settings/i }).click();
			const settingsDialog = page.getByRole('dialog');
			await expect(settingsDialog.getByRole('alert').first()).toContainText(
				/Browser storage is blocked/i
			);
			await settingsDialog.getByRole('button', { name: 'dark', exact: true }).click();
			await expect(page.locator('html')).toHaveClass(/\bdark\b/);
			await settingsDialog.getByRole('button', { name: 'Travel Value Preset' }).click();
			await expect(settingsDialog.getByRole('button', { name: 'Travel Value Preset' })).toHaveAttribute(
				'aria-pressed',
				'true'
			);
			await page.keyboard.press('Escape');

			// Attempting to "Remember on this device" refuses to falsely show "Saved on Device"
			const combobox = page.getByRole('combobox', {
				name: /Search category, store, US city, or 4-digit MCC/i
			});
			await combobox.fill('The Copper Kettle');
			await page.keyboard.press('Enter');
			await page.getByRole('button', { name: 'Pick Category' }).click();
			await page.getByLabel('Choose exact spending category').fill('Sit-Down');
			await page.getByRole('button', { name: 'Sit-Down Restaurants' }).click();
			await page.getByRole('button', { name: 'Remember on this device' }).click();
			await expect(page.getByText('✓ Saved on Device')).toBeHidden();

			// 3. Clear All Local Data clears in-memory wallet with zero uncaught errors and surfaces explicit failure warning
			await page.getByRole('button', { name: /Open Settings/i }).click();
			const clearDialog = page.getByRole('dialog');
			await clearDialog.getByRole('button', { name: 'Clear All Local Data' }).click();
			await clearDialog.getByRole('button', { name: 'Confirm Clear All Data' }).click();

			expect(pageErrors).toEqual([]);
			await expect(page.getByRole('button', { name: /Wallet 0, Open My Wallet/i })).toBeVisible();
			await expect(
				clearDialog.getByText(/browser localStorage is blocked and could not be purged/i)
			).toBeVisible();
			await expect(
				clearDialog.getByText(
					'All local wallet data, preferences, and downloaded packs have been cleared.'
				)
			).toBeHidden();
		} finally {
			await context.close();
		}
	});
});
