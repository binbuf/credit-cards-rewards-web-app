import type { Attachment } from 'svelte/attachments';

const FOCUSABLE_SELECTOR = [
	'a[href]',
	'button:not([disabled])',
	'input:not([disabled])',
	'select:not([disabled])',
	'textarea:not([disabled])',
	'[tabindex]:not([tabindex="-1"])'
].join(', ');

export interface FocusTrapOptions {
	onEscape?: () => void;
	restoreFocus?: boolean;
}

/**
 * Svelte 5 attachment factory that traps Tab / Shift+Tab keyboard focus inside a modal/drawer,
 * invokes `onEscape` on Escape, and restores focus to the trigger element on unmount.
 */
export function createFocusTrap(options: FocusTrapOptions = {}): Attachment<HTMLElement> {
	return (node: HTMLElement) => {
		const previousFocus =
			typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
				? document.activeElement
				: null;

		function getFocusable(): HTMLElement[] {
			return Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
				(el) => el.offsetParent !== null || el.getClientRects().length > 0
			);
		}

		const focusTimer = setTimeout(() => {
			if (!node.contains(document.activeElement)) {
				const focusables = getFocusable();
				if (focusables[0]) {
					focusables[0].focus();
				} else {
					node.focus();
				}
			}
		}, 0);

		function handleKeydown(event: KeyboardEvent): void {
			if (event.key === 'Escape') {
				if (options.onEscape) {
					event.preventDefault();
					event.stopPropagation();
					options.onEscape();
				}
				return;
			}

			if (event.key !== 'Tab') return;

			const focusables = getFocusable();
			if (focusables.length === 0) {
				event.preventDefault();
				node.focus();
				return;
			}

			const first = focusables[0];
			const last = focusables[focusables.length - 1];
			if (!first || !last) return;

			const active = document.activeElement;
			if (event.shiftKey) {
				if (active === first || !node.contains(active)) {
					event.preventDefault();
					last.focus();
				}
			} else {
				if (active === last || !node.contains(active)) {
					event.preventDefault();
					first.focus();
				}
			}
		}

		document.addEventListener('keydown', handleKeydown);

		return () => {
			clearTimeout(focusTimer);
			document.removeEventListener('keydown', handleKeydown);
			if (options.restoreFocus !== false && previousFocus && previousFocus.isConnected) {
				previousFocus.focus();
			}
		};
	};
}
