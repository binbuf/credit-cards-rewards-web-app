import { expect, test } from '@playwright/test';

test.describe('Phase 5 Opt-In Local Saved Merchants & Merchant Exceptions E2E', () => {
	test('supports opt-in Remember on this device without auto-saving, persists across reloads, wipes on Clear All Local Data, and shows WinCo/Meijer merchant exceptions', async ({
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

		// 4. Open Settings -> verify listed under Saved Local Merchants -> Clear All Local Data wipes it
		await page.getByRole('button', { name: /Open Settings/i }).click();
		const dialog = page.getByRole('dialog');
		await expect(dialog.getByText('Saved Local Merchants (1)')).toBeVisible();
		await expect(dialog.getByText('The Copper Kettle')).toBeVisible();

		await dialog.getByRole('button', { name: 'Clear All Local Data' }).click();
		await dialog.getByRole('button', { name: 'Confirm Clear All Data' }).click();
		await expect(dialog.getByText('Saved Local Merchants (0)')).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(dialog).toBeHidden();

		// Confirm "The Copper Kettle" is back to Category Unknown after Clear All Local Data
		await combobox.fill('The Copper Kettle');
		await page.keyboard.press('Enter');
		await expect(page.getByText('? Category Unknown')).toBeVisible();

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
});
