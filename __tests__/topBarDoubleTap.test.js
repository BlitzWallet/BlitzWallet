import React from 'react';
import { create, act } from 'react-test-renderer';

const mockGoBack = jest.fn();
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ goBack: mockGoBack }),
}));
jest.mock('../context-store/theme', () => ({
  useTheme: () => ({ tokens: { divider: '#000', ground: '#ffffff' } }),
}));
jest.mock('../app/constants', () => ({
  CONTENT_KEYBOARD_OFFSET: 10,
  FONT: {},
  SIZES: {},
}));
jest.mock('../app/functions/CustomElements/textTheme', () => () => null);
jest.mock('../app/functions/CustomElements/redesign/IconButton', () => {
  const IconButton = () => null;
  return { __esModule: true, default: IconButton };
});
jest.mock('../app/functions/CustomElements/redesign/sheetSurface', () => ({
  useInSheet: () => false,
}));
jest.mock('react-native-keyboard-controller', () => ({
  KeyboardController: { dismiss: jest.fn() },
}));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: () => null }));

import TopBar from '../app/functions/CustomElements/redesign/TopBar';
import IconButton from '../app/functions/CustomElements/redesign/IconButton';

test('a double tap goes back once even when the first tap changes `fade`', async () => {
  let tree;
  await act(async () => {
    tree = create(<TopBar fade={false} />);
  });
  const tap = () =>
    act(async () => tree.root.findByType(IconButton).props.onPress());
  await tap();
  await act(async () => tree.update(<TopBar fade />));
  await tap();
  expect(mockGoBack).toHaveBeenCalledTimes(1);
  await act(async () => tree.unmount());
});
