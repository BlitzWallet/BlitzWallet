import {
  createContext,
  useState,
  useContext,
  useEffect,
  useMemo,
  useCallback,
} from 'react';
import {getLocalStorageItem, setLocalStorageItem} from '../app/functions';
import {MODES, SKINS, ACTIVE_SKIN} from '../app/constants/themes';

// Initiate context
const ThemeContextManager = createContext(null);

// App.tsx renders nothing until the theme is known, so a read that never answers
// must not hold the native splash. The defaults shown then are not saved.
const THEME_READ_TIMEOUT_MS = 5000;

const GlobalThemeProvider = ({children}) => {
  const [theme, setTheme] = useState(null);
  const [darkModeType, setDarkModeType] = useState(null);
  // Dev-only skin (gallery switcher). Release builds always use ACTIVE_SKIN.
  const [devSkin, setDevSkin] = useState(ACTIVE_SKIN);

  const toggleDarkModeType = useCallback(param => {
    const mode = param ? 'dim' : 'lights-out';
    setLocalStorageItem('darkModeType', mode);
    setDarkModeType(param);
  }, []);

  const toggleTheme = useCallback(async param => {
    const mode = param ? 'light' : 'dark';
    setLocalStorageItem('colorScheme', mode);
    setTheme(param);
  }, []);

  useEffect(() => {
    const fallback = setTimeout(() => {
      setTheme(prev => prev ?? false);
      setDarkModeType(prev => prev ?? true);
    }, THEME_READ_TIMEOUT_MS);
    (async () => {
      const [storedTheme, savedDarkMode] = await Promise.all([
        getLocalStorageItem('colorScheme'),
        getLocalStorageItem('darkModeType'),
      ]);
      const darkModeType =
        savedDarkMode === null ? true : savedDarkMode === 'dim';
      const theme = storedTheme === null ? false : storedTheme !== 'dark';

      toggleTheme(theme);
      toggleDarkModeType(darkModeType);
      clearTimeout(fallback);
    })();
    return () => clearTimeout(fallback);
  }, []);

  // Same mapping as GetThemeColors: theme=true is dark, darkModeType=true is Lights out.
  const mode = theme ? (darkModeType ? 'lightsOut' : 'dim') : 'light';
  const activeSkin = __DEV__ ? devSkin : ACTIVE_SKIN;
  const tokens = useMemo(
    () => ({...MODES[mode], ...SKINS[activeSkin]?.overrides?.[mode]}),
    [mode, activeSkin],
  );

  const contextValue = useMemo(
    () => ({
      theme,
      toggleTheme,
      darkModeType,
      toggleDarkModeType,
      mode,
      skin: activeSkin,
      setSkin: __DEV__ ? setDevSkin : undefined,
      tokens,
    }),
    [
      theme,
      toggleTheme,
      darkModeType,
      toggleDarkModeType,
      mode,
      activeSkin,
      tokens,
    ],
  );

  return (
    <ThemeContextManager.Provider value={contextValue}>
      {children}
    </ThemeContextManager.Provider>
  );
};

function useGlobalThemeContext() {
  const context = useContext(ThemeContextManager);
  if (!context) {
    throw new Error(
      'useGlobalThemeContext must be used within a GlobalThemeProvider',
    );
  }
  return context;
}

function useTheme() {
  const {tokens, mode} = useGlobalThemeContext();
  return {tokens, mode, scheme: tokens.scheme};
}

export {
  ThemeContextManager,
  GlobalThemeProvider,
  useGlobalThemeContext,
  useTheme,
};
