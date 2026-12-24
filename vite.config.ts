import tailwindcss from '@tailwindcss/vite';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

export default defineConfig({
	plugins: [tailwindcss(), sveltekit()],
	build: {
		// Prevent Vite from inlining small font subsets as data: URIs so strict `font-src 'self'` CSP has zero violations
		assetsInlineLimit: 0
	}
});
