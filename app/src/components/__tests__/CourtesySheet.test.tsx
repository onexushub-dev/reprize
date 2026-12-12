import { fireEvent, render, screen } from '@testing-library/react-native';

import { setLocale } from '../../i18n';
import { CourtesySheet } from '../CourtesySheet';

jest.mock('../../account/account', () => ({ useAccount: jest.fn() }));
jest.mock('../../account/SignInButtons', () => ({ SignInButtons: () => null }));
jest.mock('../../analytics', () => ({ track: jest.fn() }));
jest.mock('../../cloud/courtesy', () => ({
  courtesiesLeft: jest.fn(),
  knownCourtesies: jest.fn(() => undefined),
  spendCourtesy: jest.fn(),
}));
jest.mock('../../cloud/receive', () => ({ deviceId: () => 'dev' }));
jest.mock('../../payments/priceStore', () => ({ usePrices: () => ({}) }));

const { useAccount } = jest.requireMock('../../account/account');
const { courtesiesLeft } = jest.requireMock('../../cloud/courtesy');

const props = { visible: true, shareId: 'sh1', clips: 3, onChoose: jest.fn(), onDismissed: jest.fn() };

beforeEach(() => {
  jest.clearAllMocks();
  setLocale('pt-BR');
  useAccount.mockReturnValue({ ready: true, account: { id: 'a1' } });
});

test('the offer step asks the choice in words and offers to keep the courtesy for another recording', async () => {
  courtesiesLeft.mockResolvedValue(1);
  await render(<CourtesySheet {...props} />);
  expect(await screen.findByText('Usar sua gravação grátis nesta?')).toBeTruthy();
  expect(screen.getByText('Você salva e envia todos os clipes desta gravação, com os recursos do PRO.')).toBeTruthy();
  expect(screen.getByText(/Vale uma vez por conta: você escolhe em qual\./)).toBeTruthy();
  expect(screen.getByText('Usar nesta gravação')).toBeTruthy();
  expect(screen.getByText('Guardar para outra')).toBeTruthy();
  expect(screen.queryByText('Agora não')).toBeNull();
});

test('Guardar para outra closes the sheet as a cancel, spending nothing', async () => {
  courtesiesLeft.mockResolvedValue(1);
  await render(<CourtesySheet {...props} />);
  fireEvent.press(await screen.findByText('Guardar para outra'));
  expect(props.onChoose).toHaveBeenCalledWith('cancel');
  expect(props.onChoose).toHaveBeenCalledTimes(1);
});

test('the exhausted step still says Agora não', async () => {
  courtesiesLeft.mockResolvedValue(0);
  await render(<CourtesySheet {...props} />);
  expect(await screen.findByText('Agora não')).toBeTruthy();
  expect(screen.queryByText('Guardar para outra')).toBeNull();
});
