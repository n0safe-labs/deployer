import { isIP } from 'node:net'

import { ValidationError } from '@n0safe-labs/errors'

import { blockedAddress } from '@deployer/shared/core/modules/notifications/ssrf'

/**
 * A push endpoint must be an HTTPS URL that is not an obvious internal address.
 *
 * The endpoint is not decoration: the server POSTs to it, so an unchecked value
 * is a server-side request to an arbitrary host — the shape of an SSRF. Browsers
 * only ever produce `https://` push endpoints, so rejecting anything else costs a
 * legitimate client nothing. A literal private/metadata address is refused here
 * synchronously; the full resolve-and-pin check runs in the transport before the
 * endpoint is stored (`WebPushTransport.validate`).
 */
function unusableEndpoint(message: string): never {
    throw new ValidationError('push endpoint is not usable', [
        {
            path: 'endpoint',
            code: 'invalid_format',
            severity: 'error',
            message,
        },
    ])
}

/**
 * The push domain's rules. Pure: no database, no Effect, no HTTP.
 *
 * Decisions about SUBSCRIPTIONS live here — is this endpoint usable, does this key
 * material look like a subscription, what does a delivery report say. SQL belongs to
 * the repository and the wire shape to the contract.
 */
export const pushRules = {
    assertUsableEndpoint(endpoint: string): void {
        let url: URL
        try {
            url = new URL(endpoint)
        } catch {
            return unusableEndpoint(
                'must be an https:// URL, because the server posts to it'
            )
        }
        if (url.protocol !== 'https:')
            return unusableEndpoint(
                'must be an https:// URL, because the server posts to it'
            )
        if (url.username !== '' || url.password !== '')
            return unusableEndpoint('must not carry credentials')
        if (url.hostname === '')
            return unusableEndpoint('must name a host')

        const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '')
        if (isIP(host) !== 0 && blockedAddress(host))
            return unusableEndpoint('must not point at an internal address')
    },

    assertUsableKey(value: string, field: string, minimumLength: number): void {
        // `p256dh` is an uncompressed P-256 point (65 bytes → 87 base64url characters)
        // and `auth` is 16 bytes (→ 22). The floors are set below those so a different
        // encoding is still accepted, while a truncated or empty value — the realistic
        // mistake — is not.
        const isBase64Url = /^[A-Za-z0-9_-]+$/.test(value)
        if (!isBase64Url || value.length < minimumLength) {
            throw new ValidationError(`push key ${field} is not usable`, [
                {
                    path: `keys.${field}`,
                    code: 'invalid_format',
                    severity: 'error',
                    message: `must be base64url of at least ${String(minimumLength)} characters`,
                },
            ])
        }
    },
} as const
