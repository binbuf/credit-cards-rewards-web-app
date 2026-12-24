import { expect, test } from '@playwright/test';

test.describe('Phase 1 static build & privacy invariants', () => {
	test('renders home catalog and prerendered card detail with strict CSP and zero third-party requests', async ({
		page
	}) => {
		const externalRequests: string[] = [];
		page.on('request', (req) => {
			const url = new URL(req.url());
			if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') {
				externalRequests.push(req.url());
			}
		});

		await page.goto('/');
		await expect(page.getByRole('heading', { name: 'US Credit Card Rewards Catalog' })).toBeVisible();

		// Verify strict CSP meta tag is emitted by SvelteKit static build
		const cspContent = await page
			.locator('meta[http-equiv="content-security-policy"]')
			.getAttribute('content');
		expect(cspContent).toContain("connect-src 'self'");
		expect(cspContent).toContain("font-src 'self'");

		// Navigate to a prerendered card detail page
		await page.getByRole('link', { name: /Chase Freedom Flex/i }).click();
		await expect(page.getByRole('heading', { name: 'Chase Freedom Flex' })).toBeVisible();
		await expect(page.getByText('Official Issuer Terms')).toBeVisible();

		// Zero third-party network requests (self-hosted fonts, no analytics, no external APIs)
		expect(externalRequests).toEqual([]);
	});
});
