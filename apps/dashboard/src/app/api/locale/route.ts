import { NextResponse, type NextRequest } from 'next/server'

import { LOCALE_COOKIE, isLocale } from '@/i18n/core/locales'
import { safeReturnTo } from '@/i18n/core/return-to'
import {
    correlationIdFor,
    gatewayErrorBody,
    gatewayErrorStatus,
} from '@/lib/api/api-proxy'
import type { GatewayErrorCode } from '@/lib/api/api-proxy'
import { createLogger } from '@/lib/system/logger'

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
const log = createLogger('api-locale')

function errorNameOf(error: unknown): string {
    return error instanceof Error ? error.name : typeof error
}

function errorResponse(
    code: string,
    message: string,
    status: number,
    correlationId: string
): Response {
    return Response.json(
        { code, message, correlationId },
        {
            status,
            headers: {
                'cache-control': 'no-store',
                'x-request-id': correlationId,
            },
        }
    )
}

function gatewayErrorResponse(
    code: GatewayErrorCode,
    correlationId: string
): Response {
    return Response.json(gatewayErrorBody(code, correlationId), {
        status: gatewayErrorStatus(code),
        headers: {
            'cache-control': 'no-store',
            'x-request-id': correlationId,
        },
    })
}

export async function POST(request: NextRequest): Promise<Response> {
    const pathname = new URL(request.url).pathname
    const correlationId = correlationIdFor(request.headers.get('x-request-id'))

    const logFailure = (
        status: number,
        errorName: string,
        upstreamStatus: number | null = null
    ) => {
        const fields = {
            method: request.method,
            pathname,
            status,
            correlationId,
            errorName,
            upstreamStatus,
        }
        if (status >= 500) {
            log.error('locale preference failed', fields)
        } else {
            log.warn('locale preference failed', fields)
        }
    }

    let form: FormData
    try {
        form = await request.formData()
    } catch (error) {
        logFailure(400, errorNameOf(error))
        return errorResponse(
            'BAD_REQUEST',
            'Invalid form body.',
            400,
            correlationId
        )
    }

    const requested = form.get('locale')
    if (typeof requested !== 'string' || !isLocale(requested)) {
        logFailure(400, 'UnsupportedLocale')
        return errorResponse(
            'BAD_REQUEST',
            'Unsupported locale.',
            400,
            correlationId
        )
    }

    const apiUrl = process.env.API_URL
    if (apiUrl === undefined || apiUrl.trim() === '') {
        logFailure(502, 'MissingApiUrl')
        return gatewayErrorResponse('BAD_GATEWAY', correlationId)
    }

    let response: Response
    try {
        response = await fetch(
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
    } catch (error) {
        const errorName = errorNameOf(error)
        const code: GatewayErrorCode =
            errorName === 'TimeoutError' ? 'GATEWAY_TIMEOUT' : 'BAD_GATEWAY'
        logFailure(gatewayErrorStatus(code), errorName)
        return gatewayErrorResponse(code, correlationId)
    }

    if (!response.ok) {
        if (response.body !== null) {
            await response.body.cancel().catch(() => undefined)
        }
        logFailure(502, 'UpstreamHttpError', response.status)
        return gatewayErrorResponse('BAD_GATEWAY', correlationId)
    }

    const next = NextResponse.redirect(
        new URL(safeReturnTo(form.get('returnTo'), request.url), request.url),
        303
    )
    next.headers.set('x-request-id', correlationId)
    next.cookies.set(LOCALE_COOKIE, requested, {
        path: '/',
        sameSite: 'lax',
        httpOnly: true,
        maxAge: 60 * 60 * 24 * 365,
    })
    log.info('locale preference saved', {
        method: request.method,
        pathname,
        status: 303,
        correlationId,
    })
    return next
}
