import type { TargetGuardOptions } from '@deployer/shared/core/modules/notifications/ssrf/ssrf'
import {
    UnsafeNotificationTarget,
    pinnedAddressLookup,
    resolveNotificationTarget,
} from '@deployer/shared/core/modules/notifications/ssrf/ssrf'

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
 * The resolve/pin primitive is shared with notifications (`resolveNotificationTarget`
 * + `pinnedAddressLookup`); this wrapper only maps its refusal to the webhook
 * domain's error. A hostile DNS server cannot answer public for the check and
 * private for the connection, because the connection never performs its own
 * lookup.
 */
export async function resolveWebhookTarget(
    raw: string,
    options: ResolveWebhookTargetOptions = {}
): Promise<ResolvedWebhookTarget> {
    try {
        return await resolveNotificationTarget(raw, {
            allowInsecure: true,
            ...(options.resolve === undefined
                ? {}
                : { resolve: options.resolve }),
        })
    } catch (error) {
        if (error instanceof UnsafeNotificationTarget) {
            throw new WebhookValidationError(
                error.message.replace(/^Notification target/, 'Webhook target')
            )
        }
        throw error
    }
}

/** Pin the addresses the guard approved; see `pinnedAddressLookup`. */
export function pinnedWebhookLookup(
    addresses: readonly ResolvedWebhookAddress[]
): WebhookLookup {
    return pinnedAddressLookup(addresses)
}
