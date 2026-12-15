import { describeFailure } from '@deployer/shared/core/utils/effects'

import {
    FleetInvalid,
    FleetNotFound,
    FleetUnauthorized,
    FleetUpstreamFailed,
} from '@/core/fleet.errors'

import { CloudProviderError } from './cloud-provider.error'

/**
 * Remove a stored credential from text before it becomes a message or a row.
 *
 * Provider errors are built from response bodies, which a provider (or a proxy in front of one)
 * could echo a token into. The platform owns the token, so it removes the exact value before the
 * text is stored in `last_error` or returned to a client.
 */
export function redactSecret(text: string, secret: string | undefined): string {
    return secret === undefined || secret.length === 0
        ? text
        : text.replaceAll(secret, '[redacted]')
}

/**
 * Turn a provider refusal into the fleet's public error vocabulary.
 *
 * The provider's message is written for an operator and never contains the token: the HTTP
 * client builds it from the response body only. `context` names what was being done, so the
 * sentence still makes sense when the provider's own explanation is terse. The account token is
 * redacted as a second line of defence.
 */
export function cloudProviderFailure(
    cause: unknown,
    context: string,
    secret?: string
): FleetUnauthorized | FleetNotFound | FleetInvalid | FleetUpstreamFailed {
    if (cause instanceof CloudProviderError) {
        const reason = redactSecret(`${context}: ${cause.message}`, secret)
        switch (cause.kind) {
            case 'unauthorized':
                return new FleetUnauthorized({ reason })
            case 'not_found':
                return new FleetNotFound({ reason })
            case 'invalid':
                return new FleetInvalid({ reason })
            case 'unavailable':
                return new FleetUpstreamFailed({ reason })
        }
    }
    return new FleetUpstreamFailed({
        reason: redactSecret(`${context}: ${describeFailure(cause)}`, secret),
    })
}
