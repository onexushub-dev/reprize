import { createFlapDetector } from '../flap';

test('five returns in ten seconds are a loop, told once', () => {
  const told = jest.fn();
  const d = createFlapDetector(told);
  for (let i = 0; i < 20; i++) d.active(i * 100);
  expect(told).toHaveBeenCalledTimes(1);
});

test('someone going back and forth normally is not a loop', () => {
  const told = jest.fn();
  const d = createFlapDetector(told);
  for (let i = 0; i < 20; i++) d.active(i * 4000);
  expect(told).not.toHaveBeenCalled();
});
