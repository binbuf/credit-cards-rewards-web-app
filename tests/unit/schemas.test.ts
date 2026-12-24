import { describe, expect, it } from 'vitest';
import {
	LocalUserPreferencesSchema,
	RewardRuleSchema,
	RotationPeriodSchema,
	StatePoiPackSchema
} from '../../src/lib/schemas/index.js';

describe('Domain Zod schemas', () => {
	it('rejects a RewardRule with an empty match object (must have >= 1 positive dimension)', () => {
		const res = RewardRuleSchema.safeParse({
			id: 'invalid-empty-rule',
			label: 'Broken Rule',
			rate: 5,
			eligibility: 'unconditional',
			match: {}
		});
		expect(res.success).toBe(false);
	});

	it('accepts standalone payment-method and standalone channel rules with omitted categoryIds', () => {
		const applePayRule = RewardRuleSchema.safeParse({
			id: 'apple-pay-2pct',
			label: 'Apple Pay Anywhere',
			rate: 2,
			eligibility: 'unconditional',
			match: {
				paymentMethods: ['apple_pay']
			}
		});
		expect(applePayRule.success).toBe(true);

		const onlineChannelRule = RewardRuleSchema.safeParse({
			id: 'online-3pct',
			label: 'Online Shopping',
			rate: 3,
			eligibility: 'requires_user_selection',
			match: {
				channels: ['online', 'in_app']
			}
		});
		expect(onlineChannelRule.success).toBe(true);
	});

	it('rejects a RotationPeriod where activationDeadline is after endDate or startDate > endDate', () => {
		const badDeadline = RotationPeriodSchema.safeParse({
			id: '2027-Q1',
			label: 'Q1 2027',
			startDate: '2027-01-01',
			endDate: '2027-03-31',
			activationDeadline: '2027-04-02',
			rate: 5,
			additiveBonusDelta: 4,
			stackableWithStaticRules: true,
			capGroup: {
				id: 'q1-cap',
				label: '$1,500 cap',
				amountUsd: 1500,
				period: 'quarterly',
				postCapRate: 1,
				assumptionDisclosure: 'Assumes $1,500 quarterly cap available'
			},
			status: 'confirmed',
			categories: [{ label: 'Groceries', categoryIds: ['groceries.supermarkets'] }],
			authoritativeSourceUrl: 'https://www.chase.com/personal/credit-cards/freedom/freedomfive'
		});
		expect(badDeadline.success).toBe(false);
	});

	it('supports local-only three-state rotation activation preferences without sensitive data', () => {
		const parsed = LocalUserPreferencesSchema.parse({
			schemaVersion: 1,
			walletCardIds: ['chase-freedom-flex', 'amex-gold'],
			rotationActivationByPeriod: {
				'chase-freedom-flex-quarterly:2026-Q4': 'activated',
				'discover-it-quarterly:2026-Q4': 'unactivated'
			}
		});
		expect(parsed.walletCardIds).toEqual(['chase-freedom-flex', 'amex-gold']);
		expect(parsed.rotationActivationByPeriod['chase-freedom-flex-quarterly:2026-Q4']).toBe(
			'activated'
		);
		expect(parsed.valuationMode).toBe('cash');
	});

	it('preserves source-specific licensing in StatePoiPack attribution', () => {
		const pack = StatePoiPackSchema.parse({
			schemaVersion: 1,
			stateCode: 'WY',
			stateName: 'Wyoming',
			packVersion: '2027-01-15.abc123',
			generatedAt: '2027-01-15T06:00:00Z',
			attribution: {
				sources: [
					{
						name: 'Overture Maps Foundation (Places)',
						license: 'CDLA-Permissive-2.0',
						url: 'https://docs.overturemaps.org/guides/places/'
					},
					{
						name: 'Foursquare Open Source Places (via Overture)',
						license: 'Apache-2.0',
						url: 'https://docs.overturemaps.org/guides/places/',
						datasetScope: 'Foursquare-contributed Places records'
					}
				]
			},
			categoryDict: ['dining.restaurants'],
			cityDict: ['Cheyenne'],
			records: [['Sample Diner', 0, 0]]
		});
		expect(pack.attribution.sources).toHaveLength(2);
		expect(pack.attribution.sources[1]?.license).toBe('Apache-2.0');
	});
});
