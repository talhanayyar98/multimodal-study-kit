'use client';
import { createContext, useContext } from 'react';

/** The example study is in English, or in Finnish with `?lang=fi`. */
export type Language = 'en' | 'fi';

const Context = createContext<Language>('en');

export const LanguageProvider = Context.Provider;

export function useLanguage(): Language {
  return useContext(Context);
}

/** From the address. Only in the browser: a static page doesn't know it. */
export function languageFromAddress(): Language {
  return new URLSearchParams(location.search).get('lang') === 'fi' ? 'fi' : 'en';
}
