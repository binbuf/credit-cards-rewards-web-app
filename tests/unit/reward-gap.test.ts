import { describe, expect, it } from 'vitest';
import { formatRewardGap } from '../../src/lib/utils/format.js';

describe('Purchase estimate comparisons', () => {
	it('compares rounded cents, including a one-cent lead and a tie on a small purchase', () => {
		const first = { netRewardUsd: 1.15, effectiveReturnPct: 4 };
		const second = { netRewardUsd: 1.14, effectiveReturnPct: 3.96 };
		expect(formatRewardGap(first, second, 2)).toBe('$0.01 more than #2');
		expect(formatRewardGap(second, first, 1)).toBe('$0.01 less than #1');
		expect(formatRewardGap(first, { ...second, netRewardUsd: 1.15 }, 2)).toBe('Tied with #2');
	});

	it('describes a lower-fee winner without claiming a lead on the purchase', () => {
		const first = { effectiveReturnPct: 2 };
		const second = { effectiveReturnPct: 2.04 };
		expect(formatRewardGap(first, second, 2)).toBe('Lower annual fee · 0.04 percentage points less than #2');
		expect(formatRewardGap(second, first, 1)).toBe('0.04 percentage points more than #1');
	});
});
