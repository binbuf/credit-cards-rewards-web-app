import { describe, expect, it } from 'vitest';
import {
	CapOverrideKeySchema,
	IsoDateSchema,
	LocalUserPreferencesSchema,
	makeCapOverrideKey,
	makeRotationActivationKey,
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

	it('rejects invalid calendar dates (e.g. Feb 29 in non-leap year, Apr 31, month 13)', () => {
		expect(IsoDateSchema.safeParse('2026-02-29').success).toBe(false);
		expect(IsoDateSchema.safeParse('2026-02-31').success).toBe(false);
		expect(IsoDateSchema.safeParse('2026-04-31').success).toBe(false);
		expect(IsoDateSchema.safeParse('2026-13-01').success).toBe(false);
		expect(IsoDateSchema.safeParse('2026-00-10').success).toBe(false);

		expect(IsoDateSchema.safeParse('2024-02-29').success).toBe(true);
		expect(IsoDateSchema.safeParse('2026-12-24').success).toBe(true);
	});

	it('rejects a RotationPeriod where activationDeadline > endDate, startDate > endDate, or confirmed without verifiedAt', () => {
		const basePeriod = {
			id: '2027-Q1',
			label: 'Q1 2027',
			startDate: '2027-01-01',
			endDate: '2027-03-31',
			activationDeadline: '2027-03-14',
			rate: 5,
			additiveBonusDelta: 4,
			stackableWithStaticRules: true,
			capGroup: {
				id: 'q1-cap',
				label: '$1,500 cap',
				amountUsd: 1500,
				period: 'quarterly' as const,
				postCapRate: 1,
				assumptionDisclosure: 'Assumes $1,500 quarterly cap available'
			},
			status: 'confirmed' as const,
			categories: [{ label: 'Groceries', categoryIds: ['groceries.supermarkets'] }],
			authoritativeSourceUrl: 'https://media.chase.com/news/chase-freedom-2027-q1-categories',
			verifiedAt: '2026-12-24'
		};

		expect(RotationPeriodSchema.safeParse(basePeriod).success).toBe(true);
		expect(
			RotationPeriodSchema.safeParse({ ...basePeriod, activationDeadline: '2027-04-02' }).success
		).toBe(false);
		expect(
			RotationPeriodSchema.safeParse({ ...basePeriod, startDate: '2027-04-01' }).success
		).toBe(false);

		const { verifiedAt: _omit, ...missingVerifiedAt } = basePeriod;
		void _omit;
		expect(RotationPeriodSchema.safeParse(missingVerifiedAt).success).toBe(false);
	});

	it('enforces card-scoped activation keys (<cardId>:<scheduleId>:<periodId>) and rejects schedule-only keys', () => {
		const cffKey = makeRotationActivationKey(
			'chase-freedom-flex',
			'chase-freedom-flex-quarterly',
			'2026-Q4'
		);
		const legacyKey = makeRotationActivationKey(
			'chase-freedom-legacy',
			'chase-freedom-flex-quarterly',
			'2026-Q4'
		);

		const parsed = LocalUserPreferencesSchema.parse({
			schemaVersion: 1,
			walletCardIds: ['chase-freedom-flex', 'chase-freedom-legacy'],
			rotationActivationByPeriod: {
				[cffKey]: 'activated',
				[legacyKey]: 'unactivated'
			}
		});
		expect(parsed.rotationActivationByPeriod[cffKey]).toBe('activated');
		expect(parsed.rotationActivationByPeriod[legacyKey]).toBe('unactivated');

		// Schedule-only key without cardId must be rejected so activation state cannot leak between cards
		const leakedKey = LocalUserPreferencesSchema.safeParse({
			schemaVersion: 1,
			rotationActivationByPeriod: {
				'chase-freedom-flex-quarterly:2026-Q4': 'activated'
			}
		});
		expect(leakedKey.success).toBe(false);
	});

	it('enforces card-scoped cap override keys (<cardId>:<capGroupId>) to prevent shared rotation cap leakage', () => {
		const cffCapKey = makeCapOverrideKey('chase-freedom-flex', 'cff-2026-q4-cap');
		const legacyCapKey = makeCapOverrideKey('chase-freedom-legacy', 'cff-2026-q4-cap');

		expect(cffCapKey).toBe('chase-freedom-flex:cff-2026-q4-cap');
		expect(legacyCapKey).toBe('chase-freedom-legacy:cff-2026-q4-cap');
		expect(cffCapKey).not.toBe(legacyCapKey);

		expect(CapOverrideKeySchema.safeParse(cffCapKey).success).toBe(true);
		expect(CapOverrideKeySchema.safeParse(legacyCapKey).success).toBe(true);

		// Unscoped capGroupId without cardId must be rejected
		expect(CapOverrideKeySchema.safeParse('cff-2026-q4-cap').success).toBe(false);
		expect(CapOverrideKeySchema.safeParse('a:b:c').success).toBe(false);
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
