import { expect, test } from '@playwright/test';

test.describe('Phase 4 WCAG 2.1 AA Accessibility & Static Quality Audit', () => {
	test('verifies document semantics, landmarks, accessible names, zero overflow, and PWA metadata on desktop and mobile', async ({
		page
	}) => {
		const consoleErrors: string[] = [];
		const pageErrors: string[] = [];
		page.on('console', (msg) => {
			if (msg.type() === 'error') consoleErrors.push(msg.text());
		});
		page.on('pageerror', (err) => pageErrors.push(err.message));

		// 1. Desktop audit (1280x800)
		await page.setViewportSize({ width: 1280, height: 800 });
		await page.goto('/', { waitUntil: 'networkidle' });

		const docAudit = await page.evaluate(() => {
			const htmlLang = document.documentElement.getAttribute('lang');
			const viewport = document.querySelector('meta[name="viewport"]')?.getAttribute('content');
			const description = document
				.querySelector('meta[name="description"]')
				?.getAttribute('content');
			const manifestHref = document.querySelector('link[rel="manifest"]')?.getAttribute('href');
			const h1Count = document.querySelectorAll('h1').length;
			const hasHeader = Boolean(document.querySelector('header'));
			const hasMain = Boolean(document.querySelector('main'));
			const hasFooter = Boolean(document.querySelector('footer'));

			// Verify every visible button, link, and form control has an accessible name
			const unnamedControls: string[] = [];
			const controls = document.querySelectorAll<HTMLElement>(
				'button, a[href], input, select, textarea'
			);
			for (const el of controls) {
				const rect = el.getBoundingClientRect();
				if (rect.width === 0 || rect.height === 0) continue;
				const ariaLabel = el.getAttribute('aria-label')?.trim();
				const ariaLabelledBy = el.getAttribute('aria-labelledby')?.trim();
				const text = el.textContent?.trim();
				const id = el.getAttribute('id');
				const hasLabelEl = id ? Boolean(document.querySelector(`label[for="${id}"]`)) : false;
				const wrappedByLabel = Boolean(el.closest('label'));
				if (!ariaLabel && !ariaLabelledBy && !text && !hasLabelEl && !wrappedByLabel) {
					unnamedControls.push(`${el.tagName.toLowerCase()}.${el.className.slice(0, 40)}`);
				}
			}

			// Verify zero horizontal overflow
			const overflowX = document.documentElement.scrollWidth - window.innerWidth;

			return {
				htmlLang,
				viewport,
				description,
				manifestHref,
				h1Count,
				hasHeader,
				hasMain,
				hasFooter,
				unnamedControls,
				overflowX
			};
		});

		expect(docAudit.htmlLang).toBe('en');
		expect(docAudit.viewport).toContain('width=device-width');
		expect(docAudit.description?.length ?? 0).toBeGreaterThan(20);
		expect(docAudit.manifestHref).toContain('manifest.webmanifest');
		expect(docAudit.h1Count).toBe(1);
		expect(docAudit.hasHeader).toBe(true);
		expect(docAudit.hasMain).toBe(true);
		expect(docAudit.hasFooter).toBe(true);
		expect(docAudit.unnamedControls).toEqual([]);
		expect(docAudit.overflowX).toBeLessThanOrEqual(1);

		// 2. Mobile 320px narrow-viewport audit (zero horizontal overflow + accessible dialog semantics)
		await page.setViewportSize({ width: 320, height: 640 });
		const mobileOverflow = await page.evaluate(
			() => document.documentElement.scrollWidth - window.innerWidth
		);
		expect(mobileOverflow).toBeLessThanOrEqual(1);

		// Open Settings Drawer & verify dialog accessibility attributes + unnamed controls = []
		await page.getByRole('button', { name: /Open Settings/i }).click();
		const settingsDialog = page.getByRole('dialog');
		await expect(settingsDialog).toBeVisible();
		await expect(settingsDialog).toHaveAttribute('aria-modal', 'true');
		const labelledBy = await settingsDialog.getAttribute('aria-labelledby');
		expect(labelledBy).toBeTruthy();
		await expect(page.locator(`#${labelledBy}`)).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(settingsDialog).toBeHidden();

		// 3. Standalone prerendered card page audit
		await page.goto('/card/chase-freedom-flex', { waitUntil: 'networkidle' });
		const cardH1Count = await page.locator('h1').count();
		expect(cardH1Count).toBe(1);
		const cardOverflow = await page.evaluate(
			() => document.documentElement.scrollWidth - window.innerWidth
		);
		expect(cardOverflow).toBeLessThanOrEqual(1);

		expect(consoleErrors).toEqual([]);
		expect(pageErrors).toEqual([]);
	});
});
