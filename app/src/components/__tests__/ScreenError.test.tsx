import { fireEvent, render, screen } from '@testing-library/react-native';

import { reportError } from '../../analytics';
import { ScreenError } from '../ScreenError';

jest.mock('../../analytics', () => ({ reportError: jest.fn() }));

test('a screen that broke is reported once and can be tried again', async () => {
  const retry = jest.fn(async () => {});
  const error = new Error('x');
  const view = await render(<ScreenError error={error} retry={retry} />);
  await view.rerender(<ScreenError error={error} retry={retry} />);
  expect(reportError).toHaveBeenCalledTimes(1);
  expect(reportError).toHaveBeenCalledWith('screen', error);
  await fireEvent.press(screen.getByRole('button', { name: 'Tentar de novo' }));
  expect(retry).toHaveBeenCalled();
});
