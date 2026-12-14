import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

import { Context, Effect } from 'effect'

import { FleetUnauthorized } from '@/core/fleet.errors'

import type { GitProviderWebhookCandidate } from '../git-provider.types'

/** The headers a provider signs with, as the ORPC codec decodes them. */
export type GitProviderWebhookHeaderBag = Readonly<
    Record<string, string | string[] | undefined>
>

export type GitProviderSignatureInput = {
    provider: string
    /** Undefined when the request carried no decodable headers: verification fails closed. */
    headers: GitProviderWebhookHeaderBag | undefined
    /** The EXACT bytes the provider signed; re-serializing the parsed body breaks the MAC. */
    rawBody: string | Buffer | undefined
    secret: string
}

function headerValue(
    headers: GitProviderWebhookHeaderBag | undefined,
    name: string
): string | null {
    if (headers === undefined) return null
    const value = headers[name]
    if (typeof value === 'string') return value.length === 0 ? null : value
    if (Array.isArray(value)) {
        const first = value[0]
        return typeof first === 'string' && first.length > 0 ? first : null
    }
    return null
}

/**
 * Constant-time comparison of two strings. Both sides are hashed first so the
 * comparison length is fixed: a wrong-length signature cannot be distinguished
 * from a wrong one by timing.
 */
function constantTimeEqual(left: string, right: string): boolean {
    const leftDigest = createHash('sha256').update(left, 'utf8').digest()
    const rightDigest = createHash('sha256').update(right, 'utf8').digest()
    return timingSafeEqual(leftDigest, rightDigest)
}

function hmacHex(rawBody: string | Buffer, secret: string): string {
    return createHmac('sha256', secret).update(rawBody).digest('hex')
}

/** `sha256=<hex>` (GitHub/Bitbucket style). */
function prefixedSignatureMatches(
    value: string | null,
    expectedHex: string
): boolean {
    if (value === null) return false
    const prefix = 'sha256='
    if (!value.toLowerCase().startsWith(prefix)) return false
    return constantTimeEqual(
        value.slice(prefix.length).toLowerCase(),
        expectedHex
    )
}

/**
 * Verify one provider delivery against one secret. Pure and timing-safe; a
 * missing raw body, a missing header or an empty secret is `false` (fail
 * closed), never an accidental success.
 *
 * | provider   | header                                   | scheme                    |
 * |------------|------------------------------------------|---------------------------|
 * | `github`   | `x-hub-signature-256`                    | HMAC-SHA256, `sha256=`    |
 * | `gitlab`   | `x-gitlab-token`                         | shared token, constant eq |
 * | `bitbucket`| `x-hub-signature`                        | HMAC-SHA256, `sha256=`    |
 * | `gitea`    | `x-gitea-signature` (bare hex)           | HMAC-SHA256, no prefix    |
 * | `gitea`    | or `x-hub-signature-256` (some proxies)  | HMAC-SHA256, `sha256=`    |
 */
export function verifyProviderSignature(
    input: GitProviderSignatureInput
): boolean {
    const { provider, headers, rawBody, secret } = input
    if (rawBody === undefined) return false
    if (secret.length === 0) return false
    const body =
        typeof rawBody === 'string' ? rawBody : rawBody.toString('utf8')
    // An empty body cannot be a signed JSON delivery; treat it as missing.
    if (body.length === 0) return false

    switch (provider) {
        case 'github':
            return prefixedSignatureMatches(
                headerValue(headers, 'x-hub-signature-256'),
                hmacHex(body, secret)
            )
        case 'gitlab':
            return constantTimeEqual(
                headerValue(headers, 'x-gitlab-token') ?? '',
                secret
            )
        case 'bitbucket':
            return prefixedSignatureMatches(
                headerValue(headers, 'x-hub-signature'),
                hmacHex(body, secret)
            )
        case 'gitea': {
            const bare = headerValue(headers, 'x-gitea-signature')
            if (bare !== null) {
                return constantTimeEqual(
                    bare.toLowerCase(),
                    hmacHex(body, secret)
                )
            }
            return prefixedSignatureMatches(
                headerValue(headers, 'x-hub-signature-256'),
                hmacHex(body, secret)
            )
        }
        default:
            return false
    }
}

export type GitProviderSignatureServiceShape = {
    /**
     * Find the connection whose secret signed this delivery. Every candidate is
     * tried (no early exit) so the time taken does not name which one matched.
     */
    readonly verify: (input: {
        provider: string
        headers: GitProviderWebhookHeaderBag | undefined
        rawBody: string | Buffer | undefined
        candidates: readonly GitProviderWebhookCandidate[]
    }) => Effect.Effect<GitProviderWebhookCandidate, FleetUnauthorized>
}

export class GitProviderSignatureService extends Context.Service<
    GitProviderSignatureService,
    GitProviderSignatureServiceShape
>()('fleet/GitProviderSignatureService') {
    static readonly live = class GitProviderSignatureServiceImpl implements GitProviderSignatureServiceShape {
        verify(input: {
            provider: string
            headers: GitProviderWebhookHeaderBag | undefined
            rawBody: string | Buffer | undefined
            candidates: readonly GitProviderWebhookCandidate[]
        }): ReturnType<GitProviderSignatureServiceShape['verify']> {
            return Effect.gen(function* () {
                let matched: GitProviderWebhookCandidate | null = null
                for (const candidate of input.candidates) {
                    const secret = candidate.webhookSecret
                    if (secret === null || secret.length === 0) continue
                    const verified = verifyProviderSignature({
                        provider: candidate.provider,
                        headers: input.headers,
                        rawBody: input.rawBody,
                        secret,
                    })
                    if (verified && matched === null) {
                        matched = candidate
                    }
                }
                if (matched === null) {
                    return yield* new FleetUnauthorized({
                        reason: `No ${input.provider} connection could verify this delivery`,
                    })
                }
                return matched
            })
        }
    }
}
