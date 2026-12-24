import { expect, test } from '@playwright/test';

test.describe('Static build & privacy invariants', () => {
	test('renders home catalog, detail sheet, and prerendered card detail with strict CSP and zero third-party requests', async ({
		page
	}) => {
		const externalRequests: string[] = [];
		const consoleErrors: string[] = [];
		page.on('console', (msg) => {
			if (msg.type() === 'error') consoleErrors.push(msg.text());
		});
		page.on('request', (req) => {
			const url = new URL(req.url());
			if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') {
				externalRequests.push(req.url());
			}
		});

		await page.goto('/');
		await expect(page.getByRole('heading', { name: 'Best Card for Any Purchase' })).toBeVisible();

		// Verify strict CSP meta tag is emitted by SvelteKit static build
		const cspContent = await page
			.locator('meta[http-equiv="content-security-policy"]')
			.getAttribute('content');
		expect(cspContent).toContain("connect-src 'self'");
		expect(cspContent).toContain("font-src 'self'");

		// Clicking a card on Home opens the accessible shallow-routed Detail Sheet
		await page.getByRole('link', { name: /Chase Freedom Flex/i }).first().click();
		const dialog = page.getByRole('dialog');
		await expect(dialog).toBeVisible();
		await expect(dialog.getByRole('link', { name: /Official Issuer Terms/i })).toBeVisible();

		// Navigating directly to the prerendered /card/[slug] page works standalone
		await page.goto('/card/chase-freedom-flex');
		await expect(page.getByRole('heading', { name: 'Chase Freedom Flex' })).toBeVisible();
		await expect(page.getByRole('link', { name: /Official Issuer Terms/i })).toBeVisible();

		// Zero third-party network requests and zero CSP/console errors
		expect(externalRequests).toEqual([]);
		expect(consoleErrors).toEqual([]);
	});
});
