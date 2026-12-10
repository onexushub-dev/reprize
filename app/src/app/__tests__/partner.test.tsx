import { fireEvent, render, screen } from '@testing-library/react-native';
import { Alert, Platform } from 'react-native';

import { setLocale } from '../../i18n';
import { applyPartnerCode, partner, takePartnerOffer } from '../../partner';
import { openPaywall } from '../../payments/feedback';
import { setPricesForTest } from '../../payments/priceStore';
import PartnerCode from '../p/[code]';
import PartnerTyped from '../partner';
import PartnerOffer from '../partner-offer';

const mockRouter = { replace: jest.fn(), push: jest.fn(), back: jest.fn(), dismissTo: jest.fn(), canGoBack: jest.fn(() => true) };
let mockParams: { code?: string } = {};

jest.mock('expo-router', () => ({
  router: {
    replace: (...a: unknown[]) => mockRouter.replace(...a),
    push: (...a: unknown[]) => mockRouter.push(...a),
    back: (...a: unknown[]) => mockRouter.back(...a),
    dismissTo: (...a: unknown[]) => mockRouter.dismissTo(...a),
    canGoBack: () => mockRouter.canGoBack(),
  },
  useLocalSearchParams: () => mockParams,
}));
jest.mock('../../partner', () => ({
  applyPartnerCode: jest.fn(),
  takePartnerOffer: jest.fn(),
  partner: {
    current: jest.fn(() => ({ code: 'PROFJOAO', name: 'Prof. João', offering: 'partner_p20', discountPercent: 20 })),
    active: jest.fn(() => ({ code: 'PROFJOAO', name: 'Prof. João', offering: 'partner_p20', discountPercent: 20 })),
  },
}));
jest.mock('../../data/mmkv', () => ({ repo: { getPrefs: () => ({ onboardingDone: true }) } }));
jest.mock('../../payments/feedback', () => ({ openPaywall: jest.fn(async () => 'cancelled') }));
let mockPhase = 'idle';
jest.mock('../../session/SessionContext', () => ({ useSession: () => ({ state: { phase: mockPhase } }) }));

const apply = applyPartnerCode as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  setLocale('en');
  Platform.OS = 'ios';
  mockParams = {};
  mockRouter.canGoBack.mockReturnValue(true);
  mockPhase = 'idle';
  (partner.current as jest.Mock).mockReturnValue({ code: 'PROFJOAO', name: 'Prof. João', offering: 'partner_p20', discountPercent: 20 });
  (partner.active as jest.Mock).mockReturnValue({ code: 'PROFJOAO', name: 'Prof. João', offering: 'partner_p20', discountPercent: 20 });
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});

describe('/p/[code]', () => {
  it('applies the code from the link with source "link" and shows the applied state', async () => {
    mockParams = { code: 'profjoao' };
    apply.mockResolvedValue('applied');
    await render(<PartnerCode />);
    expect(apply).toHaveBeenCalledWith('profjoao', 'link');
    expect(apply).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('You have 20% off PRO, referred by Prof. João.')).toBeTruthy();
  });

  it('shows the normal and the discounted prices, the monthly one first, and the trial on the button', async () => {
    setPricesForTest({ pro: { monthly: '$6.90', annual: '$49.90', trialDays: 7 }, tiers: { partner_p20: { monthly: '$5.50', annual: '$39.90', trialDays: 7 } } });
    mockParams = { code: 'PROFJOAO' };
    apply.mockResolvedValue('applied');
    await render(<PartnerCode />);
    expect(await screen.findByLabelText('Monthly: from $6.90 to $5.50/month')).toBeTruthy();
    expect(screen.getByLabelText('Yearly: from $49.90 to $39.90/year')).toBeTruthy();
    expect(screen.getByText('Then $5.50/month or $39.90/year')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Try it free with the discount' }));
    expect(openPaywall).toHaveBeenCalledWith(expect.any(Function), 'partner');
    await screen.unmount();
    setPricesForTest({ tiers: {} });
  });

  it.each(['ios', 'android'] as const)('"Get the discount" opens the partner paywall on %s', async (os) => {
    Platform.OS = os;
    mockParams = { code: 'PROFJOAO' };
    apply.mockResolvedValue('applied');
    await render(<PartnerCode />);
    await fireEvent.press(await screen.findByText('Get the discount'));
    expect(openPaywall).toHaveBeenCalledWith(expect.any(Function), 'partner');
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it.each([
    ['invalid', 'Code not found. Check it with the person who referred you.'],
    ['pending', "No connection right now. We'll confirm the code as soon as you're back online."],
    ['locked', 'This code is not valid for people who already have PRO or already used another code.'],
  ])('says so when the result is %s, with no discount button', async (result, text) => {
    mockParams = { code: 'PROFJOAO' };
    apply.mockResolvedValue(result);
    await render(<PartnerCode />);
    expect(await screen.findByText(text)).toBeTruthy();
    expect(screen.queryByText('Get the discount')).toBeNull();
  });

  it('applies again when the link changes while the screen stays mounted', async () => {
    mockParams = { code: 'AAA111' };
    apply.mockResolvedValue('applied');
    const view = await render(<PartnerCode />);
    mockParams = { code: 'BBB222' };
    await view.rerender(<PartnerCode />);
    expect(apply).toHaveBeenCalledWith('AAA111', 'link');
    expect(apply).toHaveBeenCalledWith('BBB222', 'link');
    expect(apply).toHaveBeenCalledTimes(2);
  });

  it('can be closed while the code is still being checked', async () => {
    mockParams = { code: 'PROFJOAO' };
    apply.mockReturnValue(new Promise(() => {}));
    await render(<PartnerCode />);
    await fireEvent.press(screen.getByText('Close'));
    expect(mockRouter.dismissTo).toHaveBeenCalledWith('/setup');
  });

  it('a code waiting for a connection is not shown as an error', async () => {
    mockParams = { code: 'PROFJOAO' };
    apply.mockResolvedValue('pending');
    await render(<PartnerCode />);
    await screen.findByText("No connection right now. We'll confirm the code as soon as you're back online.");
    expect(screen.queryByTestId('partner-badge')).toBeNull();
  });

  it('a code that is not found keeps the error badge', async () => {
    mockParams = { code: 'NOPE' };
    apply.mockResolvedValue('invalid');
    await render(<PartnerCode />);
    await screen.findByText('Code not found. Check it with the person who referred you.');
    expect(screen.getByTestId('partner-badge')).toBeTruthy();
  });

  it('closing goes to the camera, never back into the link', async () => {
    mockParams = { code: 'PROFJOAO' };
    apply.mockResolvedValue('applied');
    await render(<PartnerCode />);
    await fireEvent.press(await screen.findByText('Not now'));
    expect(mockRouter.dismissTo).toHaveBeenCalledWith('/setup');
    expect(mockRouter.back).not.toHaveBeenCalled();
  });
});

describe('after the discount paywall', () => {
  it.each(['purchased', 'restored'])('the link screen goes to the camera once the paywall ends %s', async (outcome) => {
    (openPaywall as jest.Mock).mockResolvedValueOnce(outcome);
    mockParams = { code: 'PROFJOAO' };
    apply.mockResolvedValue('applied');
    await render(<PartnerCode />);
    await fireEvent.press(await screen.findByText('Get the discount'));
    expect(mockRouter.dismissTo).toHaveBeenCalledWith('/setup');
  });

  it('the link screen stays when the paywall is cancelled, so the discount can still be taken', async () => {
    mockParams = { code: 'PROFJOAO' };
    apply.mockResolvedValue('applied');
    await render(<PartnerCode />);
    await fireEvent.press(await screen.findByText('Get the discount'));
    expect(mockRouter.dismissTo).not.toHaveBeenCalled();
    expect(screen.getByText('Get the discount')).toBeTruthy();
  });

  it('the typed-code screen closes after a purchase', async () => {
    (openPaywall as jest.Mock).mockResolvedValueOnce('purchased');
    apply.mockResolvedValue('applied');
    await render(<PartnerTyped />);
    await fireEvent.changeText(screen.getByPlaceholderText('Enter the code'), 'profjoao');
    await fireEvent.press(screen.getByText('Apply code'));
    await fireEvent.press(await screen.findByText('Get the discount'));
    expect(mockRouter.back).toHaveBeenCalled();
  });

  it('the install offer closes after a purchase', async () => {
    (openPaywall as jest.Mock).mockResolvedValueOnce('purchased');
    await render(<PartnerOffer />);
    await fireEvent.press(screen.getByText('Get the discount'));
    expect(mockRouter.back).toHaveBeenCalled();
  });
});

describe('/partner', () => {
  it('applies the typed code with source "typed"', async () => {
    apply.mockResolvedValue('applied');
    await render(<PartnerTyped />);
    await fireEvent.changeText(screen.getByPlaceholderText('Enter the code'), 'profjoao');
    await fireEvent.press(screen.getByText('Apply code'));
    expect(apply).toHaveBeenCalledWith('profjoao', 'typed');
    expect(await screen.findByText('Code applied')).toBeTruthy();
  });

  it('does not apply an empty field', async () => {
    await render(<PartnerTyped />);
    await fireEvent.press(screen.getByText('Apply code'));
    expect(apply).not.toHaveBeenCalled();
  });

  it('keeps the field and says so when the code is not found', async () => {
    apply.mockResolvedValue('invalid');
    await render(<PartnerTyped />);
    await fireEvent.changeText(screen.getByPlaceholderText('Enter the code'), 'nope');
    await fireEvent.press(screen.getByText('Apply code'));
    expect(await screen.findByText('Code not found. Check it with the person who referred you.')).toBeTruthy();
    expect(screen.getByPlaceholderText('Enter the code')).toBeTruthy();
  });

  it('closing goes back, or to the start when there is nothing behind', async () => {
    await render(<PartnerTyped />);
    await fireEvent.press(screen.getByText('Close'));
    expect(mockRouter.back).toHaveBeenCalled();
    mockRouter.canGoBack.mockReturnValue(false);
    await fireEvent.press(screen.getByText('Close'));
    expect(mockRouter.replace).toHaveBeenCalledWith('/');
  });
});

describe('/partner-offer (a code that came with the install)', () => {
  it('shows the discount of the code already applied, without applying it again', async () => {
    await render(<PartnerOffer />);
    expect(screen.getByText('You have 20% off PRO, referred by Prof. João.')).toBeTruthy();
    expect(apply).not.toHaveBeenCalled();
  });

  it('marks the offer as shown once it is on screen', async () => {
    await render(<PartnerOffer />);
    expect(takePartnerOffer).toHaveBeenCalledTimes(1);
  });

  it('"Get the discount" opens the partner paywall', async () => {
    await render(<PartnerOffer />);
    await fireEvent.press(screen.getByText('Get the discount'));
    expect(openPaywall).toHaveBeenCalledWith(expect.any(Function), 'partner');
  });

  it('"Not now" goes back to the camera', async () => {
    await render(<PartnerOffer />);
    await fireEvent.press(screen.getByText('Not now'));
    expect(mockRouter.back).toHaveBeenCalled();
  });

  it('closes itself when a recording starts under it (from a remote)', async () => {
    mockPhase = 'starting';
    await render(<PartnerOffer />);
    expect(mockRouter.back).toHaveBeenCalled();
  });

  it('stays open while the camera is idle', async () => {
    await render(<PartnerOffer />);
    expect(mockRouter.back).not.toHaveBeenCalled();
  });

  it('closes itself when the code no longer gives a discount', async () => {
    (partner.active as jest.Mock).mockReturnValue(null);
    await render(<PartnerOffer />);
    expect(mockRouter.back).toHaveBeenCalled();
  });
});
