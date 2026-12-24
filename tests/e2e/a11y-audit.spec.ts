import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const WCAG_21_AA_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

async function assertZeroWcagViolations(page: Page, contextLabel: string): Promise<void> {
	// Wait for any in-flight CSS color/theme transitions to settle before measuring contrast
	await page.evaluate(async () => {
		await Promise.allSettled(document.getAnimations().map((a) => a.finished));
	});
	const results = await new AxeBuilder({ page }).withTags(WCAG_21_AA_TAGS).analyze();
	const summary = results.violations.map((v) => ({
		id: v.id,
		impact: v.impact,
		help: v.help,
		nodes: v.nodes.slice(0, 3).map((n) => ({
			target: n.target,
			failureSummary: n.failureSummary
		}))
	}));
	expect(summary, `WCAG 2.1 AA violations in ${contextLabel}`).toEqual([]);
}

test.describe('Phase 4 WCAG 2.1 AA Accessibility Audit (axe-core)', () => {
	test('passes axe-core WCAG 2.1 AA with zero violations across Home, Filtered Rankings, Overlays, and Card Page (light & dark)', async ({
		page
	}) => {
		const consoleErrors: string[] = [];
		const pageErrors: string[] = [];
		page.on('console', (msg) => {
			if (msg.type() === 'error') consoleErrors.push(msg.text());
		});
		page.on('pageerror', (err) => pageErrors.push(err.message));

		// 1. Desktop Home Page — Light Mode
		await page.setViewportSize({ width: 1280, height: 800 });
		await page.emulateMedia({ colorScheme: 'light' });
		await page.goto('/', { waitUntil: 'networkidle' });
		await assertZeroWcagViolations(page, 'Home (Desktop Light)');

		// 2. Filtered Recommendation View (Curated Merchant) — Light Mode
		const combobox = page.getByRole('combobox', {
			name: /Search category, store, US city, or 4-digit MCC/i
		});
		await combobox.fill('Costco Wholesale');
		await page.getByRole('option', { name: /Costco Wholesale/i }).first().click();
		await expect(page.getByRole('article', { name: 'Best credit card pick' })).toBeVisible();
		await assertZeroWcagViolations(page, 'Filtered Rankings — Curated (Light)');

		// 3. Card Detail Sheet — Light Mode
		await page
			.getByRole('article', { name: 'Best credit card pick' })
			.getByRole('link', { name: 'Breakdown' })
			.click();
		await expect(page.getByRole('dialog')).toBeVisible();
		await assertZeroWcagViolations(page, 'Card Detail Sheet (Light)');
		await page.keyboard.press('Escape');
		await expect(page.getByRole('dialog')).toBeHidden();

		// 4. Wallet Drawer — Light Mode
		await page.getByRole('button', { name: /Open My Wallet/i }).click();
		await expect(page.getByRole('dialog')).toBeVisible();
		await assertZeroWcagViolations(page, 'Wallet Drawer (Light)');
		await page.keyboard.press('Escape');
		await expect(page.getByRole('dialog')).toBeHidden();

		// 5. Settings Drawer + switch to Dark Mode
		await page.getByRole('button', { name: /Open Settings/i }).click();
		const settingsDialog = page.getByRole('dialog');
		await expect(settingsDialog).toBeVisible();
		await assertZeroWcagViolations(page, 'Settings Drawer (Light)');

		await settingsDialog.getByRole('button', { name: 'dark', exact: true }).click();
		await assertZeroWcagViolations(page, 'Settings Drawer (Dark)');
		await page.keyboard.press('Escape');
		await expect(settingsDialog).toBeHidden();

		// 6. Home Page — Dark Mode (Mobile 390x844) + zero horizontal overflow at 320px
		await page.getByRole('button', { name: 'All Cards' }).click();
		await page.setViewportSize({ width: 390, height: 844 });
		await assertZeroWcagViolations(page, 'Home (Mobile Dark)');

		await page.setViewportSize({ width: 320, height: 640 });
		const mobileOverflow = await page.evaluate(
			() => document.documentElement.scrollWidth - window.innerWidth
		);
		expect(mobileOverflow).toBeLessThanOrEqual(1);

		// 7. Standalone Prerendered Card Page — Dark & Light Modes
		await page.setViewportSize({ width: 1280, height: 800 });
		await page.goto('/card/chase-freedom-flex', { waitUntil: 'networkidle' });
		await assertZeroWcagViolations(page, 'Standalone /card/chase-freedom-flex (Dark)');

		await page.getByRole('button', { name: /Open Settings/i }).click();
		await page.getByRole('dialog').getByRole('button', { name: 'light', exact: true }).click();
		await page.keyboard.press('Escape');
		await assertZeroWcagViolations(page, 'Standalone /card/chase-freedom-flex (Light)');

		expect(consoleErrors).toEqual([]);
		expect(pageErrors).toEqual([]);
	});
});
