// APPS-F16: the sheet must be gone before the caller acts on the choice. A
// popup opened earlier sits on top of the sheet, and the sheet's delayed
// goBack then removes the popup instead of the sheet.
import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';

const mockNavigate = { goBack: jest.fn(), popTo: jest.fn() };
let mockButton;

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigate,
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: key => key }),
}));
jest.mock('../app/functions/displayAmount', () => ({
  formatSats: String,
  formatUsd: String,
}));
jest.mock('../app/functions/CustomElements/button', () => props => {
  mockButton = props;
  return null;
});
jest.mock('../app/functions/CustomElements/redesign/CurrencyIcon', () => ({
  __esModule: true,
  default: () => null,
  assetDividerInset: () => 0,
}));
jest.mock(
  '../app/functions/CustomElements/redesign/SheetHeader',
  () => () => null,
);
jest.mock(
  '../app/functions/CustomElements/redesign/ListCard',
  () => () => null,
);
jest.mock('../app/functions/CustomElements/redesign/PickRow', () => () => null);
jest.mock('../context-store/context', () => ({
  useGlobalContextProvider: () => ({ masterInfoObject: {} }),
}));
jest.mock('../context-store/nodeContext', () => ({
  useNodeContext: () => ({ fiatStats: {} }),
}));
jest.mock('../context-store/userBalanceContext', () => ({
  useUserBalanceContext: () => ({ bitcoinBalance: 1, dollarBalanceToken: 1 }),
}));

import SelectPaymentMethod from '../app/components/admin/homeComponents/sendBitcoin/components/selectPaymentMethod';

it('closes the sheet, then reports the choice', () => {
  const calls = [];
  mockNavigate.goBack.mockImplementation(() => calls.push('goBack'));
  let afterClose;
  act(() => {
    ReactTestRenderer.create(
      <SelectPaymentMethod
        confirmText="Pay"
        onSelectMethod={method => calls.push(method)}
        handleBackPressFunction={fn => {
          afterClose = fn;
        }}
      />,
    );
  });

  act(() => mockButton.actionFunction());
  expect(calls).toEqual([]);

  act(() => afterClose());
  expect(calls).toEqual(['goBack', 'BTC']);
});
