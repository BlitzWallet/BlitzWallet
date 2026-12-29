// SEND-F02: a typed @contact lookup must show progress on the Next button, and
// only the lookup: invoices and addresses navigate at once and must not.
import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import SendModal from '../../app/components/admin/homeComponents/sendBitcoin/sendModal';

const mockNavigate = jest.fn();
let mockFinishLookup;

function mockStub(name) {
  const MockReact = require('react');
  const Stub = ({ children, right }) =>
    MockReact.createElement(MockReact.Fragment, null, children, right);
  Stub.displayName = name;
  return { __esModule: true, default: Stub };
}

jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: require('react-native').View },
  useSharedValue: value => ({ value }),
  useAnimatedStyle: fn => fn(),
  withTiming: value => value,
}));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
  useFocusEffect: () => {},
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: key => key }),
}));
jest.mock('expo-clipboard', () => ({
  hasStringAsync: jest.fn(async () => false),
}));
jest.mock('../../app/constants', () => ({ SHADOWS: {}, SIZES: {} }));
jest.mock('../../context-store/theme', () => ({
  useTheme: () => ({ tokens: {} }),
}));
jest.mock('../../context-store/insetsProvider', () => ({
  useGlobalInsets: () => ({ bottomPadding: 0 }),
}));
jest.mock('../../context-store/globalContacts', () => ({
  useGlobalContacts: () => ({
    decodedAddedContacts: [{ uniqueName: 'bob', uuid: 'bob-id' }],
    globalContactsInformation: { myProfile: { name: 'Me' } },
  }),
}));
jest.mock('../../context-store/imageCache', () => ({
  useImageCache: () => ({ cache: {} }),
}));
jest.mock('../../app/functions', () => ({
  resolveExternalChainNavigation: jest.fn(),
}));
jest.mock('../../app/functions/sendBitcoin/handlePreSendPageParsing', () =>
  jest.fn(input => ({ btcAdress: input })),
);
jest.mock(
  '../../app/components/admin/homeComponents/contacts/internalComponents/getReceiveAddressAndKindForPayment',
  () => jest.fn(() => new Promise(resolve => (mockFinishLookup = resolve))),
);
jest.mock('../../app/functions/getClipboardText', () => jest.fn());
jest.mock('../../app/functions/CustomElements/themeIcon', () =>
  mockStub('icon'),
);
jest.mock('../../app/functions/CustomElements', () => ({
  ThemeText: () => null,
}));
jest.mock('../../app/functions/CustomElements/redesign/UserInput', () =>
  mockStub('UserInput'),
);
jest.mock('../../app/functions/CustomElements/redesign/BottomFade', () =>
  mockStub('BottomFade'),
);
jest.mock('../../app/functions/CustomElements/button', () => ({
  __esModule: true,
  default: function CustomButton() {
    return null;
  },
}));

const render = async () => {
  let tree;
  await act(async () => {
    tree = ReactTestRenderer.create(<SendModal contentWidth={300} />);
  });
  const input = () =>
    tree.root.find(node => node.type.displayName === 'UserInput');
  const button = () =>
    tree.root.find(node => node.type.name === 'CustomButton').props;
  const type = async text => {
    await act(async () => input().props.onChangeText(text));
    await act(async () => {
      button().actionFunction();
    });
  };
  return { button, type };
};

test('the button loads while a contact is looked up, then recovers', async () => {
  const { button, type } = await render();
  expect(button().useLoading).toBeFalsy();

  await type('@bob');
  expect(button().useLoading).toBe(true);

  await act(async () =>
    mockFinishLookup({
      didWork: false,
      error: 'errormessages.fullDeeplinkError',
    }),
  );
  expect(button().useLoading).toBe(false);
});

test('an address that needs no lookup shows no loading state', async () => {
  const { button, type } = await render();

  await type('lnbc1example');
  expect(mockNavigate).toHaveBeenCalledWith(
    'ConfirmPaymentScreen',
    expect.objectContaining({ btcAdress: 'lnbc1example' }),
  );
  expect(button().useLoading).toBeFalsy();
});
