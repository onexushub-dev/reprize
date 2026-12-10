import { act, renderHook } from '@testing-library/react-native';

import { NO_PRICES, type Prices } from '../prices';
import { setPricesForTest, startPrices, usePrices } from '../priceStore';

const some: Prices = { pro: { monthly: 'a', annual: 'b', trialDays: 7 }, tiers: {} };

test('reads at launch, again when the plan changes, and a failed read keeps the last prices', async () => {
  setPricesForTest(NO_PRICES);
  let answer: Prices | null = some;
  let pro = false;
  const heard: (() => void)[] = [];
  const prices = jest.fn(async () => answer);
  const { result } = await renderHook(() => usePrices());
  let stop: () => void = () => {};
  await act(async () => {
    stop = startPrices({ prices }, { subscribe: (fn) => (heard.push(fn), () => {}), getSnapshot: () => ({ proActive: pro }) });
  });
  expect(result.current).toEqual(some);
  await act(async () => heard.forEach((fn) => fn()));
  expect(prices).toHaveBeenCalledTimes(1); // the same plan: nothing to ask
  answer = null;
  pro = true;
  await act(async () => heard.forEach((fn) => fn()));
  expect(prices).toHaveBeenCalledTimes(2);
  expect(result.current).toEqual(some);
  stop();
  await act(async () => setPricesForTest(NO_PRICES));
});
