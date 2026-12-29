/* eslint-env jest */
import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { AppState, Dimensions, Platform, Text } from 'react-native';
import * as Network from 'expo-network';
import { AppStatusProvider, useAppStatus } from '../../context-store/appStatus';

const mockRemove = jest.fn();
const mockNetworkRemove = jest.fn();
let addListenerSpy = null;

jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(async () => ({ isInternetReachable: true })),
  addNetworkStateListener: jest.fn(() => ({ remove: mockNetworkRemove })),
}));

jest.mock('../../navigation/navigationService', () => ({
  navigationRef: { addListener: jest.fn(() => () => {}) },
}));

jest.mock('../../app/functions/crashlyticsLogs', () => ({
  crashlyticsLogReport: jest.fn(),
}));

let renderer;
function renderProvider() {
  return ReactTestRenderer.create(
    <AppStatusProvider>
      <Text>child</Text>
    </AppStatusProvider>,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  addListenerSpy?.mockRestore();
  addListenerSpy = jest
    .spyOn(Dimensions, 'addEventListener')
    .mockImplementation(() => ({ remove: mockRemove }));
  renderer = null;
});

describe('AppStatusProvider subscription lifecycle', () => {
  it('subscribes to dimension changes on mount', async () => {
    await act(async () => {
      renderer = renderProvider();
    });

    expect(addListenerSpy).toHaveBeenCalledWith('change', expect.any(Function));
  });

  it('removes the dimension listener on unmount', async () => {
    await act(async () => {
      renderer = renderProvider();
    });

    await act(async () => {
      renderer.unmount();
    });

    expect(mockRemove).toHaveBeenCalledTimes(1);
  });

  it('does not leak duplicate dimension subscriptions across remounts', async () => {
    await act(async () => {
      renderer = renderProvider();
    });
    await act(async () => {
      renderer.unmount();
    });
    await act(async () => {
      renderer = renderProvider();
    });

    expect(addListenerSpy).toHaveBeenCalledTimes(2);
    expect(mockRemove).toHaveBeenCalledTimes(1);
  });
});

describe('AppStatusProvider screenDimensions', () => {
  // On react-native-web, 'screen' is window.screen: the physical monitor.
  const MONITOR = { width: 1512, height: 982, scale: 2, fontScale: 1 };
  const BROWSER_WINDOW = { width: 420, height: 700, scale: 2, fontScale: 1 };

  async function renderAndRead() {
    let latest;
    function Probe() {
      latest = useAppStatus().screenDimensions;
      return null;
    }
    await act(async () => {
      renderer = ReactTestRenderer.create(
        <AppStatusProvider>
          <Probe />
        </AppStatusProvider>,
      );
    });
    return () => latest;
  }

  it('sizes against the browser window on web and follows its resizes', async () => {
    const os = jest.replaceProperty(Platform, 'OS', 'web');
    const get = jest
      .spyOn(Dimensions, 'get')
      .mockImplementation(key => (key === 'window' ? BROWSER_WINDOW : MONITOR));
    try {
      const read = await renderAndRead();
      expect(read().width).toBe(420);

      const onChange = addListenerSpy.mock.calls[0][1];
      await act(async () => {
        onChange({
          window: { ...BROWSER_WINDOW, width: 380 },
          screen: MONITOR,
        });
      });
      expect(read().width).toBe(380);
    } finally {
      os.restore();
      get.mockRestore();
    }
  });

  it('keeps the device screen on native', async () => {
    const get = jest
      .spyOn(Dimensions, 'get')
      .mockImplementation(key => (key === 'window' ? BROWSER_WINDOW : MONITOR));
    try {
      const read = await renderAndRead();
      expect(read().width).toBe(1512);
    } finally {
      get.mockRestore();
    }
  });
});

describe('AppStatusProvider network monitoring', () => {
  it('subscribes with Network.addNetworkStateListener when active, updates connectivity, and removes on unmount', async () => {
    const prevAppState = AppState.currentState;
    AppState.currentState = 'active';
    let latest;
    function Probe() {
      latest = useAppStatus().isConnectedToTheInternet;
      return null;
    }

    try {
      await act(async () => {
        renderer = ReactTestRenderer.create(
          <AppStatusProvider>
            <Probe />
          </AppStatusProvider>,
        );
      });

      expect(Network.getNetworkStateAsync).toHaveBeenCalledTimes(1);
      expect(Network.addNetworkStateListener).toHaveBeenCalledTimes(1);
      expect(latest).toBe(true);

      const listener = Network.addNetworkStateListener.mock.calls[0][0];
      await act(async () => {
        listener({ isInternetReachable: false });
      });
      expect(latest).toBe(false);

      await act(async () => {
        listener({ isInternetReachable: true });
      });
      expect(latest).toBe(true);

      await act(async () => {
        renderer.unmount();
      });
      renderer = null;
      expect(mockNetworkRemove).toHaveBeenCalledTimes(1);
    } finally {
      AppState.currentState = prevAppState;
    }
  });
});

describe('AppStatusProvider app state', () => {
  // The state can change after the first render reads it and before the effect
  // subscribes. App.tsx waits for 'active' to start, so losing it means the
  // native splash never comes down.
  it('catches a change that lands before the listener is attached', async () => {
    const prevAppState = AppState.currentState;
    AppState.currentState = 'background';
    let latest;
    function Probe() {
      latest = useAppStatus().appState;
      AppState.currentState = 'active';
      return null;
    }
    try {
      await act(async () => {
        renderer = ReactTestRenderer.create(
          <AppStatusProvider>
            <Probe />
          </AppStatusProvider>,
        );
      });
      expect(latest).toBe('active');
    } finally {
      AppState.currentState = prevAppState;
    }
  });
});
