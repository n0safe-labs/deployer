import { NextResponse, type NextRequest } from 'next/server'

import { LOCALE_COOKIE, isLocale } from '@/i18n/core/locales'
import { safeReturnTo } from '@/i18n/core/return-to'

/**
 * Persist the caller's locale, then send them back to the page they were on.
 *
 * ── WHY THIS IS A ROUTE AND NOT A SERVER ACTION ─────────────────────────────
 * The switcher is a plain HTML form so it works with JavaScript disabled and does a
 * full navigation. That navigation is what re-renders the server tree in the new
 * language: a client-side state swap would leave `<html lang>` and every server
 * string stale.
 *
 * ── WHY THE BFF IS THE WRITER ───────────────────────────────────────────────
 * The preference row belongs to the account and is owned by the BFF. This route
 * forwards the caller's cookies and the one body field; on a refusal it does NOT
 * set a local cookie, so the console never claims a preference the server did not
 * store. A short timeout keeps the form navigation from hanging on a dead BFF.
 */

const PREFERENCE_TIMEOUT_MS = 3_000

export async function POST(request: NextRequest): Promise<Response> {
    let form: FormData
    try {
        form = await request.formData()
    } catch {
        return new Response('Invalid form body.', { status: 400 })
    }

    const requested = form.get('locale')
    if (typeof requested !== 'string' || !isLocale(requested)) {
        return new Response('Unsupported locale.', { status: 400 })
    }

    const apiUrl = process.env.API_URL
    if (apiUrl === undefined || apiUrl.trim() === '') {
        return new Response('The API is not configured.', { status: 502 })
    }

    try {
        const response = await fetch(
            `${apiUrl.replace(/\/$/, '')}/i18n/preference`,
            {
                method: 'PUT',
                headers: {
                    cookie: request.headers.get('cookie') ?? '',
                    'content-type': 'application/json',
                },
                body: JSON.stringify({ locale: requested }),
                cache: 'no-store',
                signal: AbortSignal.timeout(PREFERENCE_TIMEOUT_MS),
            }
        )
        if (!response.ok) {
            return new Response('The locale preference was not saved.', {
                status: 502,
            })
        }
    } catch {
        return new Response('The locale preference was not saved.', {
            status: 502,
        })
    }

    const next = NextResponse.redirect(
        new URL(safeReturnTo(form.get('returnTo'), request.url), request.url),
        303
    )
    next.cookies.set(LOCALE_COOKIE, requested, {
        path: '/',
        sameSite: 'lax',
        httpOnly: true,
        maxAge: 60 * 60 * 24 * 365,
    })
    return next
}
