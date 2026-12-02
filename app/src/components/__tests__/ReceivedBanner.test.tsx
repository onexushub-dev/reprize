import { fireEvent, render, screen } from '@testing-library/react-native';

import { ReceivedBanner } from '../ReceivedBanner';

jest.mock('../../cloud/receive', () => ({ useReceiveProgress: jest.fn() }));

const { useReceiveProgress } = jest.requireMock('../../cloud/receive');

const received = { shareId: 'r1', code: 'c', from: 'Ana', receivedAt: 0, expiresAt: Date.now() + 5.5 * 3600 * 1000, total: 12 };
const progress = (over: Record<string, unknown>) => ({
  done: 12,
  total: 12,
  saved: 0,
  paused: false,
  state: 'active',
  slots: [],
  running: [],
  thumbs: {},
  ...over,
});

beforeEach(() => jest.clearAllMocks());

test('watched online: who sent it, how long the link lasts and that only the saved clips stay (2026-12-01)', async () => {
  useReceiveProgress.mockReturnValue(progress({}));
  await render(<ReceivedBanner sessionId="s1" received={received} />);
  expect(screen.getByText('Ana compartilhou 12 clipes')).toBeTruthy();
  expect(screen.getByText('expira em 5 h')).toBeTruthy();
  expect(screen.getByText('Só os clipes que você salvar ficam depois que o compartilhamento expirar.')).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
});

test('the sender still uploading: how many arrived', async () => {
  useReceiveProgress.mockReturnValue(progress({ done: 3, slots: [{ position: 1, number: 1 }] }));
  await render(<ReceivedBanner sessionId="s1" received={received} />);
  expect(screen.getByText('3 de 12 clipes carregados · esperando o upload dos clipes restantes finalizar')).toBeTruthy();
});

test('a clip being saved during a recording waits for it to end', async () => {
  useReceiveProgress.mockReturnValue(progress({ paused: true }));
  await render(<ReceivedBanner sessionId="s1" received={received} />);
  expect(screen.getByText('O clipe que você está salvando continua quando a gravação terminar.')).toBeTruthy();
});

test('an expired link with saved clips: they stay, and the card says so', async () => {
  useReceiveProgress.mockReturnValue(progress({ state: 'expired', saved: 2 }));
  await render(<ReceivedBanner sessionId="s1" received={received} onDelete={jest.fn()} />);
  expect(screen.getByText('2 salvos')).toBeTruthy();
  expect(screen.getByText('Este compartilhamento expirou. Peça um novo a quem gravou. Só os clipes que você salvou continuam aqui.')).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
});

test('a link over with nothing saved offers to delete the recording', async () => {
  const onDelete = jest.fn();
  useReceiveProgress.mockReturnValue(progress({ state: 'off' }));
  await render(<ReceivedBanner sessionId="s1" received={received} onDelete={onDelete} />);
  expect(screen.getByText('Nenhum clipe desta gravação foi salvo, e sem um novo compartilhamento não há mais o que assistir.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Apagar gravação' }));
  expect(onDelete).toHaveBeenCalled();
});
