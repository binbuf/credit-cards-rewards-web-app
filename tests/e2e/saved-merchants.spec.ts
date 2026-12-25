import { expect, test } from '@playwright/test';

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
		const beforeSavePrefs = await page.evaluate(() => localStorage.getItem('cardwise:v1:prefs'));
		expect(beforeSavePrefs ?? '').not.toContain('the copper kettle');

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

	test('synchronizes deletions and Clear All Local Data across two tabs so stale writes never resurrect deleted private data', async ({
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

			// Scenario A: Individual deletion in Tab 1 + theme change in Tab 2 -> deleted merchant must NOT reappear!
			await tab1.getByRole('button', { name: /Open Settings/i }).click();
			const dialog1 = tab1.getByRole('dialog');
			await expect(dialog1.getByText('Saved Local Merchants (2)')).toBeVisible();
			// Delete "The Copper Kettle" (alphabetically first)
			await dialog1.getByRole('button', { name: 'Delete' }).first().click();
			await expect(dialog1.getByText('Saved Local Merchants (1)')).toBeVisible();

			// Now change theme in Tab 2
			await tab2.getByRole('button', { name: /Open Settings/i }).click();
			const dialog2 = tab2.getByRole('dialog');
			await dialog2.getByRole('button', { name: 'dark', exact: true }).click();
			await expect(dialog2.getByText('Saved Local Merchants (1)')).toBeVisible();

			const afterIndividualDelete = await tab2.evaluate(() =>
				localStorage.getItem('cardwise:v1:prefs')
			);
			expect(afterIndividualDelete ?? '').not.toContain('the copper kettle');
			expect(afterIndividualDelete ?? '').toContain('the green door');

			// Scenario B: Clear All Local Data in Tab 1 + theme change in Tab 2 -> ZERO deleted data resurrects!
			await dialog1.getByRole('button', { name: 'Clear All Local Data' }).click();
			await dialog1.getByRole('button', { name: 'Confirm Clear All Data' }).click();
			await expect(dialog1.getByText('Saved Local Merchants (0)')).toBeVisible();

			// Change theme in Tab 2 right after Tab 1 cleared localStorage
			await dialog2.getByRole('button', { name: 'light', exact: true }).click();
			await expect(dialog2.getByText('Saved Local Merchants (0)')).toBeVisible();

			const afterFullReset = await tab2.evaluate(() => localStorage.getItem('cardwise:v1:prefs'));
			expect(afterFullReset ?? '').not.toContain('the copper kettle');
			expect(afterFullReset ?? '').not.toContain('the green door');
		} finally {
			await context.close();
		}
	});
});
