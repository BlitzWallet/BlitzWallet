import ReactTestRenderer, { act } from 'react-test-renderer';
import {
  UserBalanceProvider,
  useUserBalanceContext,
} from '../../context-store/userBalanceContext';

let mockBitcoinOnlyMode = false;

jest.mock('../../context-store/context', () => ({
  useGlobalContextProvider: () => ({
    masterInfoObject: { bitcoinOnlyMode: mockBitcoinOnlyMode },
  }),
}));
jest.mock('../../context-store/sparkContext', () => ({
  useSparkWallet: () => ({
    sparkInformation: {
      balance: 1000,
      tokens: {
        [require('../../app/constants').USDB_TOKEN_ID]: {
          balance: 5000000,
          tokenMetadata: { decimals: 6 },
        },
      },
    },
  }),
}));
jest.mock('../../context-store/flashnetContext', () => ({
  useFlashnet: () => ({ poolInfo: { currentPriceAInB: 100000 } }),
}));
jest.mock('../../app/functions/spark/flashnet', () => ({
  dollarsToSats: dollars => dollars * 1000,
}));

function readBalances() {
  let value;
  const Probe = () => {
    value = useUserBalanceContext();
    return null;
  };
  act(() => {
    ReactTestRenderer.create(
      <UserBalanceProvider>
        <Probe />
      </UserBalanceProvider>,
    );
  });
  return value;
}

it('counts dollars in a normal wallet', () => {
  mockBitcoinOnlyMode = false;
  expect(readBalances()).toMatchObject({
    dollarBalanceToken: 5,
    dollarBalanceSat: 5000,
    totalSatValue: 6000,
  });
});

it('reports no dollar balance in bitcoin-only mode', () => {
  mockBitcoinOnlyMode = true;
  expect(readBalances()).toMatchObject({
    bitcoinBalance: 1000,
    dollarBalanceToken: 0,
    dollarBalanceSat: 0,
    totalSatValue: 1000,
  });
});
