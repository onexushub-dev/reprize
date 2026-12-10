// Jest stand-in for the native RevenueCat SDK, so tests that import src/payments load without native code.
const Purchases = {
  configure: jest.fn(),
  getCustomerInfo: jest.fn(async () => ({ entitlements: { active: {} }, nonSubscriptionTransactions: [] })),
  addCustomerInfoUpdateListener: jest.fn(),
  removeCustomerInfoUpdateListener: jest.fn(() => true),
  getOfferings: jest.fn(async () => ({ current: null, all: {} as Record<string, unknown> })),
  INTRO_ELIGIBILITY_STATUS: { INTRO_ELIGIBILITY_STATUS_UNKNOWN: 0, INTRO_ELIGIBILITY_STATUS_INELIGIBLE: 1, INTRO_ELIGIBILITY_STATUS_ELIGIBLE: 2, INTRO_ELIGIBILITY_STATUS_NO_INTRO_OFFER_EXISTS: 3 },
  checkTrialOrIntroductoryPriceEligibility: jest.fn(async () => ({}) as Record<string, { status: number; description: string }>),
  setAttributes: jest.fn(async () => {}),
  setMediaSource: jest.fn(async () => {}),
  setCampaign: jest.fn(async () => {}),
  restorePurchases: jest.fn(async () => ({ entitlements: { active: {} }, nonSubscriptionTransactions: [] })),
};

export default Purchases;
