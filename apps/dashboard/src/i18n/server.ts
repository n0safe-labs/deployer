import { cookies, headers } from 'next/headers'

import { LOCALE_COOKIE, resolveLocale, type Locale } from './locales'

/**
 * The locale of the request being rendered.
 *
 * Two request-time APIs and nothing else: the cookie the switcher wrote last time,
 * and the browser's `Accept-Language` for a first visit. The result is what the root
 * layout puts on `<html lang>` and hands to `LocaleProvider`, so the server render
 * and the client context cannot disagree.
 *
 * Reading `cookies()`/`headers()` opts the route into dynamic rendering. That is the
 * point: a cached page cannot know who is asking or which language they chose.
 */
export async function getRequestLocale(): Promise<Locale> {
    const [cookieStore, headerList] = await Promise.all([cookies(), headers()])
    return resolveLocale({
        cookie: cookieStore.get(LOCALE_COOKIE)?.value,
        acceptLanguage: headerList.get('accept-language'),
    })
}
