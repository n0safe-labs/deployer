'use client'

import { createContext, useContext, useMemo, type ReactNode } from 'react'

import { DEFAULT_LOCALE, type Locale } from './locales'
import { createTranslator, type Translator } from './translate'

/**
 * The client-side locale context.
 *
 * The locale is decided on the server by the root layout (`getRequestLocale`) and
 * passed down as a prop, so the first paint is already in the right language. This
 * provider never changes it by itself: switching is a real form POST that redirects,
 * which re-runs the server render. There is no client-only state swap.
 *
 * The translator is memoized on `locale`; React Compiler is on, but the dependency
 * is one value, so the explicit memo is both cheap and honest.
 */

interface LocaleContextValue {
    readonly locale: Locale
    readonly t: Translator
}

const LocaleContext = createContext<LocaleContextValue | null>(null)

/** Outside a provider (a component test, a tooltip portal), read English rather than crash. */
const FALLBACK: LocaleContextValue = {
    locale: DEFAULT_LOCALE,
    t: createTranslator(DEFAULT_LOCALE),
}

export function LocaleProvider({
    locale,
    children,
}: {
    locale: Locale
    children: ReactNode
}) {
    const value = useMemo<LocaleContextValue>(
        () => ({ locale, t: createTranslator(locale) }),
        [locale]
    )
    return (
        <LocaleContext.Provider value={value}>
            {children}
        </LocaleContext.Provider>
    )
}

export function useLocale(): Locale {
    return (useContext(LocaleContext) ?? FALLBACK).locale
}

export function useT(): Translator {
    return (useContext(LocaleContext) ?? FALLBACK).t
}
