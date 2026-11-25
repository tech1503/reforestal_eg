// @refresh reset
// Fase 5: la lógica pura vive en src/utils/theme.js (testeable); aquí solo el provider.
import React, { createContext, useContext, useEffect, useState } from 'react';
import {
  resolveInitialTheme, applyThemeClass, persistTheme, nextTheme, THEMES,
} from '@/utils/theme';

const ThemeContext = createContext({
  theme: 'light',
  setTheme: () => null,
  toggleTheme: () => null,
});

export const ThemeProvider = ({ children }) => {
  const [theme, setTheme] = useState(() => {
    if (typeof window === 'undefined') return 'light';
    return resolveInitialTheme({
      storage: window.localStorage,
      prefersDark: window.matchMedia?.('(prefers-color-scheme: dark)')?.matches,
    });
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const root = window.document.documentElement;
    applyThemeClass(root, theme);
    persistTheme(window.localStorage, theme);
  }, [theme]);

  const toggleTheme = () => {
    setTheme((prev) => nextTheme(prev));
  };

  return (
    <ThemeContext.Provider value={{ theme, setTheme, toggleTheme, themes: THEMES }}>
      {children}
    </ThemeContext.Provider>
  );
};

export const useTheme = () => {
  const context = useContext(ThemeContext);
  if (context === undefined) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return context;
};
