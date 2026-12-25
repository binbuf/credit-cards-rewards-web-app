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
});
