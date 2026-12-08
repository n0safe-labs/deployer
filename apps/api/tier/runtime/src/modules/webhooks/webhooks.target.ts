import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'

import type { TargetGuardOptions } from '@deployer/shared/core/modules/notifications/ssrf'
import {
    UnsafeNotificationTarget,
    assertSafeNotificationUrl,
} from '@deployer/shared/core/modules/notifications/ssrf'

import { WebhookValidationError } from './webhooks.errors'

import type { ResolvedWebhookAddress } from './webhooks.types'
import type { RequestOptions } from 'node:http'

/** The lookup shape `http.request` accepts, so the transport can pin an address. */
export type WebhookLookup = NonNullable<RequestOptions['lookup']>

export type WebhookTargetResolver = NonNullable<TargetGuardOptions['resolve']>

export type ResolvedWebhookTarget = {
    readonly url: URL
    readonly addresses: readonly ResolvedWebhookAddress[]
}

export type ResolveWebhookTargetOptions = {
    /** Injectable for tests; the real resolver is the system one. */
    readonly resolve?: WebhookTargetResolver
}

/**
 * Validate a URL with the platform SSRF guard AND capture the addresses it
 * checked, so the transport can connect to exactly those addresses.
 *
 * This is the DNS-rebinding close: the guard's `resolve` callback is ours, we
 * keep every answer it accepted, and the HTTP request is given a custom
 * `lookup` that returns only those answers. A hostile DNS server cannot answer
 * public for the check and private for the connection, because the connection
 * never performs its own lookup.
 */
export async function resolveWebhookTarget(
    raw: string,
    options: ResolveWebhookTargetOptions = {}
): Promise<ResolvedWebhookTarget> {
    const answers: ResolvedWebhookAddress[] = []
    const base: TargetGuardOptions['resolve'] =
        options.resolve ?? ((host: string) => lookup(host, { all: true }))

    let url: URL
    try {
        url = await assertSafeNotificationUrl(raw, {
            allowInsecure: true,
            resolve: (host: string) => {
                const result = base(host)
                return Promise.resolve(result).then((value) => {
                    const list: readonly ResolvedWebhookAddress[] =
                        Array.isArray(value)
                            ? (value as readonly ResolvedWebhookAddress[])
                            : [value as ResolvedWebhookAddress]
                    answers.length = 0
                    for (const answer of list) answers.push(answer)
                    return value
                })
            },
        })
    } catch (error) {
        if (error instanceof UnsafeNotificationTarget) {
            throw new WebhookValidationError(
                error.message.replace(/^Notification target/, 'Webhook target')
            )
        }
        throw error
    }

    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '')
    const family = isIP(host)
    if (family !== 0) {
        // The guard already refused a blocked literal; pin it as-is.
        return { url, addresses: [{ address: host, family }] }
    }
    if (answers.length === 0)
        throw new WebhookValidationError(
            `Webhook target '${host}' did not resolve to an address`
        )
    return { url, addresses: [...answers] }
}

/**
 * A lookup that can only return the addresses the guard approved.
 *
 * A mixed (public + private) answer set never reaches this function: the guard
 * refuses the whole host. A family hint from the transport selects among the
 * approved addresses; it can never introduce a new one.
 */
export function pinnedWebhookLookup(
    addresses: readonly ResolvedWebhookAddress[]
): WebhookLookup {
    return (hostname, options, callback) => {
        const family = options.family
        const allowed =
            family === 4 || family === 6
                ? addresses.filter((answer) => answer.family === family)
                : addresses
        const usable = allowed.length > 0 ? allowed : addresses
        const first = usable[0]
        if (first === undefined) {
            callback(
                Object.assign(
                    new Error(`No approved address for '${hostname}'`),
                    { code: 'ENOTFOUND' }
                ),
                [],
                0
            )
            return
        }
        if (options.all === true) {
            callback(
                null,
                usable.map((answer) => ({
                    address: answer.address,
                    family: answer.family,
                })),
                0
            )
            return
        }
        callback(null, first.address, first.family)
    }
}
