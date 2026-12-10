import type { PurchasesOffering } from 'react-native-purchases';

import { readPrices, trialProducts } from '../prices';

const free = { price: 0, priceString: 'R$ 0,00', cycles: 1, period: 'P1W', periodUnit: 'WEEK', periodNumberOfUnits: 1 };
const pack = (identifier: string, priceString: string, extra: object = {}) => ({ product: { identifier, priceString, introPrice: free, defaultOption: null, ...extra } });
const offering = (monthly: object | null, annual: object | null) => ({ monthly, annual, availablePackages: [] }) as unknown as PurchasesOffering;
const pass = { monthly: null, annual: null, availablePackages: [pack('single_pass', 'R$ 4,90', { introPrice: null })] } as unknown as PurchasesOffering;
const pro = offering(pack('pro_monthly', 'R$ 14,90'), pack('pro_annual', 'R$ 119,90'));
const both = new Set(['pro_monthly', 'pro_annual']);

test('iOS: the prices as the store writes them and the 7-day trial for who can have it', () => {
  expect(readPrices({ current: pro, all: { default: pro, pass } }, 'ios', both)).toEqual({
    pro: { monthly: 'R$ 14,90', annual: 'R$ 119,90', trialDays: 7 },
    pass: 'R$ 4,90',
    tiers: {},
  });
});

test('iOS: no trial is promised when the store does not say this person can have it on both plans', () => {
  for (const eligible of [new Set<string>(), new Set(['pro_monthly'])])
    expect(readPrices({ current: pro, all: {} }, 'ios', eligible).pro).toEqual({ monthly: 'R$ 14,90', annual: 'R$ 119,90' });
  const paidIntro = offering(pack('pro_monthly', 'a', { introPrice: { ...free, price: 1 } }), pack('pro_annual', 'b', { introPrice: { ...free, price: 1 } }));
  expect(readPrices({ current: paidIntro, all: {} }, 'ios', both).pro).toEqual({ monthly: 'a', annual: 'b' });
});

test('Android: the free phase of the offer the store gives this person', () => {
  const option = { defaultOption: { freePhase: { billingPeriod: { unit: 'DAY', value: 7, iso8601: 'P7D' } } }, introPrice: null };
  const week = { defaultOption: { freePhase: { billingPeriod: { unit: 'WEEK', value: 1, iso8601: 'P1W' } } }, introPrice: null };
  expect(readPrices({ current: offering(pack('m', 'a', option), pack('y', 'b', week)), all: {} }, 'android', new Set()).pro).toEqual({ monthly: 'a', annual: 'b', trialDays: 7 });
  const none = { defaultOption: { freePhase: null }, introPrice: null };
  expect(readPrices({ current: offering(pack('m', 'a', none), pack('y', 'b', none)), all: {} }, 'android', new Set()).pro).toEqual({ monthly: 'a', annual: 'b' });
});

test('partner tiers have their own prices; an incomplete offering has none', () => {
  const tier = offering(pack('pro_monthly_p10', 'R$ 13,00'), pack('pro_annual_p10', 'R$ 107,90'));
  const prices = readPrices({ current: offering(pack('m', 'a'), null), all: { partner_p10: tier } }, 'ios', new Set(['pro_monthly_p10', 'pro_annual_p10']));
  expect(prices).toEqual({ tiers: { partner_p10: { monthly: 'R$ 13,00', annual: 'R$ 107,90', trialDays: 7 } } });
  expect(trialProducts({ current: pro, all: { default: pro, partner_p10: tier, pass } })).toEqual(['pro_monthly', 'pro_annual', 'pro_monthly_p10', 'pro_annual_p10']);
});
