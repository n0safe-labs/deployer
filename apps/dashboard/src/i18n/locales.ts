import {
    DEFAULT_LOCALE,
    SUPPORTED_LOCALES,
    isLocale,
    negotiateLocale,
    type Locale,
} from '@deployer/bff-contracts/modules/i18n'

/**
 * The locale model lives in the contract package: the BFF validates and stores the
 * same two values the console renders. This module only adds the browser-facing
 * pieces — the cookie name and the request-resolution order.
 */

/**
 * The cookie that remembers the caller's locale between requests.
 *
 * Named like `deployer.organization`: one `deployer.*` namespace for the console's
 * own request state, so a reader can tell platform cookies from Better Auth's.
 * It is NOT the source of truth — the BFF row is; the cookie is a cache so the
 * root layout can render the right `<html lang>` before the account read.
 */
export const LOCALE_COOKIE = 'deployer.locale'

export {
    DEFAULT_LOCALE,
    SUPPORTED_LOCALES,
    isLocale,
    negotiateLocale,
    type Locale,
}

/**
 * Which locale a request should render in.
 *
 * The cookie wins when it names a supported locale: the person chose it and the
 * BFF stored it, and honouring it is what makes the choice survive a reload. A
 * missing or stale cookie falls back to the `Accept-Language` negotiation, which
 * also falls back to `DEFAULT_LOCALE`. Pure, so the spec can pin the order.
 */
export function resolveLocale(input: {
    readonly cookie?: string | null
    readonly acceptLanguage?: string | null
}): Locale {
    const cookie = input.cookie
    if (cookie !== undefined && cookie !== null && isLocale(cookie)) {
        return cookie
    }
    return negotiateLocale(input.acceptLanguage)
}
