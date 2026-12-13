import { Effect } from 'effect'

import { SafeHttp } from '@deployer/effect-infra'
import { trimTrailingSlash } from '@deployer/shared-utils/strings'

import { AddressProbeResult, ProbeAddressOptions } from './types'

/**
 * Probe an address until one of `paths` answers 2xx.
 *
 * Never fails: "the address is not reachable" is a legitimate answer, and every
 * `SafeHttp` refusal (denied target, timeout, oversized response, transport error)
 * is a reason the caller reports. The reason never carries a resolved address —
 * `publicEgressMessage` already guarantees that for the detail.
 */
export const probeAddress = (
    address: string,
    options: ProbeAddressOptions
): Effect.Effect<AddressProbeResult, never, SafeHttp> =>
    Effect.gen(function* () {
        const clean = trimTrailingSlash(address.trim())
        if (clean === '') return { valid: false, reason: 'Address is empty' }

        // The address may name a PREFIX (`https://console.example.com/api`), not just an
        // origin: appending the probe path after it is what keeps the API route on the
        // public host. Using the URL origin here silently probed `/health` on the console
        // instead of `/api/health` and reported a healthy access point as unreachable.
        const base = /^[a-z][a-z0-9+.-]*:\/\//i.test(clean)
            ? clean
            : `https://${clean}`
        const candidates = options.paths.flatMap((path) => {
            const url = `${base}${path}`
            return options.tryBothSchemes
                ? [url, url.replace(/^https:/, 'http:')]
                : [url]
        })

        const http = yield* SafeHttp

        // `firstSuccessOf` gives "try in order, keep the first success" without
        // building a result array and searching it afterwards.
        return yield* Effect.firstSuccessOf(
            candidates.map((url) =>
                Effect.gen(function* () {
                    const startedAt = performance.now()
                    const response = yield* http.request(
                        { url },
                        options.policy
                    )
                    if (response.status < 200 || response.status >= 300) {
                        // A non-2xx is a miss, not a stop: the next candidate may answer.
                        return yield* Effect.fail(response.status)
                    }
                    return {
                        valid: true,
                        latencyMs: Math.round(performance.now() - startedAt),
                        statusCode: response.status,
                        probeUrl: url,
                    } satisfies AddressProbeResult
                })
            )
        ).pipe(
            Effect.orElseSucceed((): AddressProbeResult => ({
                valid: false,
                reason:
                    options.failureReason?.(clean) ??
                    `Address "${clean}" did not respond on ${options.paths.join(' or ')}.`,
            }))
        )
    })
