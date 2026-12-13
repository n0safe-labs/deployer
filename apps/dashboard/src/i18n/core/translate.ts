import { de } from '../messages/de'
import { en, type MessageKey } from '../messages/en'

import type { Locale } from './locales'

/**
 * The typed translator.
 *
 * Interpolation is deliberately tiny: `{name}` placeholders and nothing else. A
 * missing parameter leaves the placeholder visible instead of blanking the
 * sentence — a UI bug that shows `{count}` is easier to fix than one that renders
 * " items need you".
 *
 * `createTranslator` looks up the requested locale and falls back to English only
 * defensively: the catalogs are typed complete, so the fallback exists for a future
 * runtime catalog (or a test) that is not, never as a normal path. An unknown key
 * renders as the key itself, which is also visible in a screenshot.
 */

export type MessageParams = Record<string, string | number>

export type Translator = (key: MessageKey, params?: MessageParams) => string

/** A catalog may be partial at runtime; type completeness is enforced at build time. */
type Catalogs = Partial<Record<Locale, Partial<Record<MessageKey, string>>>>

const CATALOGS: Catalogs = { en, de }

const lookup = (
    catalog: Partial<Record<MessageKey, string>> | undefined,
    key: MessageKey
): string | undefined => (catalog === undefined ? undefined : catalog[key])

/**
 * Replace `{name}` placeholders. No formatting, no plural rules, no HTML: the
 * translator is a string function, not a template engine.
 */
export function formatMessage(
    template: string,
    params?: MessageParams
): string {
    if (params === undefined) return template
    return template.replace(/\{(\w+)\}/g, (placeholder, name: string) => {
        const value = params[name]
        return value === undefined ? placeholder : String(value)
    })
}

export function createTranslator(
    locale: Locale,
    catalogs: Catalogs = CATALOGS
): Translator {
    const catalog = catalogs[locale]
    return (key, params) => {
        const template = lookup(catalog, key) ?? lookup(en, key) ?? key
        return formatMessage(template, params)
    }
}
