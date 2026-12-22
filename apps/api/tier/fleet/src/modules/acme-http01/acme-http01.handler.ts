import { Effect } from 'effect'

import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import type { StorageFailure } from '@deployer/shared/core/modules/database/storage'

import {
    HTTP01_CHALLENGE_PATH_PREFIX,
    type Http01ChallengeHttpResponse,
    type Http01ChallengeLookupInput,
} from './acme-http01.ports'
import { AcmeHttp01Repository } from './acme-http01.repository'
import {
    canonicalizeHttp01Hostname,
    hostnameFromHostHeader,
    isValidChallengeToken,
} from './acme-http01.rules'

export const HTTP01_CHALLENGE_NOT_FOUND_BODY = ''
export const HTTP01_CHALLENGE_CONTENT_TYPE = 'text/plain; charset=utf-8'

export type ActiveHttp01ChallengeRecord = {
    readonly token: string
    readonly domain: string
    readonly keyAuthorization: string
    readonly status: 'active' | 'consumed' | 'revoked'
    readonly expiresAt: Date
}

/**
 * Pure HTTP-01 response rule: exact keyAuthorization only for an active,
 * unexpired token whose domain matches the normalized request hostname. All
 * negative cases share the same 404 body/headers (no token enumeration leak).
 */
export function serveHttp01ChallengeResponse(input: {
    readonly token: string
    readonly hostname: string
    readonly now: Date
    readonly challenge: ActiveHttp01ChallengeRecord | null
}): Http01ChallengeHttpResponse {
    const notFound: Http01ChallengeHttpResponse = {
        status: 404,
        body: HTTP01_CHALLENGE_NOT_FOUND_BODY,
        contentType: 'text/plain; charset=utf-8',
        headers: {
            'cache-control': 'no-store',
            'content-type': 'text/plain; charset=utf-8',
            'x-content-type-options': 'nosniff',
        },
    }
    if (!isValidChallengeToken(input.token)) return notFound
    const parsedHost = canonicalizeHttp01Hostname(input.hostname)
    if (!parsedHost.ok) return notFound
    const challenge = input.challenge
    if (challenge === null) return notFound
    if (challenge.token !== input.token) return notFound
    if (challenge.status !== 'active') return notFound
    const canonicalDomain = canonicalizeHttp01Hostname(challenge.domain)
    if (
        !canonicalDomain.ok ||
        canonicalDomain.hostname !== parsedHost.hostname
    ) {
        return notFound
    }
    if (challenge.expiresAt.getTime() <= input.now.getTime()) return notFound
    if (challenge.keyAuthorization.length === 0) return notFound
    return {
        status: 200,
        body: challenge.keyAuthorization,
        contentType: HTTP01_CHALLENGE_CONTENT_TYPE,
        headers: {
            'cache-control': 'no-store',
            'content-type': HTTP01_CHALLENGE_CONTENT_TYPE,
            'x-content-type-options': 'nosniff',
        },
    }
}

export class Http01ChallengeHandlerLive {
    handle(
        input: Http01ChallengeLookupInput
    ): Effect.Effect<
        Http01ChallengeHttpResponse,
        StorageFailure,
        AcmeHttp01Repository | DatabasePort
    > {
        return Effect.gen(function* () {
            const token = input.token
            const host = hostnameFromHostHeader(input.hostname)
            const now = input.now ?? new Date()
            if (!isValidChallengeToken(token) || host === null) {
                return serveHttp01ChallengeResponse({
                    token,
                    hostname: input.hostname,
                    now,
                    challenge: null,
                })
            }
            const repository = yield* AcmeHttp01Repository
            const challenge = yield* repository.findActiveChallengeForHandler({
                token,
                domain: host,
                now,
            })
            return serveHttp01ChallengeResponse({
                token,
                hostname: host,
                now,
                challenge,
            })
        })
    }
}

export const HTTP01_CHALLENGE_ROUTE = `${HTTP01_CHALLENGE_PATH_PREFIX}:token`
