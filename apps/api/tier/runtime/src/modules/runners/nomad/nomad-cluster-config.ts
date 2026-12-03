/**
 * Where the Nomad runner finds its API.
 *
 * `NOMAD_ADDR` is the only required variable (ACL-disabled clusters need no
 * token); `NOMAD_TOKEN` is sent as `X-Nomad-Token`. The namespace and datacenter
 * come from the saved runner config first, then the optional environment defaults.
 */
import { Effect } from 'effect'

import { parseRouteUrl } from '@deployer/contracts-entities/entities/ingress/index'

import { RuntimeInvalid } from '../../../core/runtime.errors'

export type NomadEnvKey =
    | 'NOMAD_ADDR'
    | 'NOMAD_TOKEN'
    | 'NOMAD_NAMESPACE'
    | 'NOMAD_DATACENTER'
    | 'NOMAD_ROUTE_BASE_URL'

export type NomadEnvReader = {
    readonly get: (key: NomadEnvKey) => string | undefined
}

export type NomadClusterConfig = {
    readonly address: string
    readonly token: string | null
    readonly namespace: string | null
    readonly datacenter: string
    readonly routeBaseUrl: string | null
}

function trimmed(value: string | undefined): string {
    return (value ?? '').trim()
}

function withoutTrailingSlash(value: string): string {
    return value.replace(/\/+$/, '')
}

export function resolveNomadClusterConfig(input: {
    readonly env: NomadEnvReader
    readonly namespace?: string | null
    readonly datacenter?: string | null
}): Effect.Effect<NomadClusterConfig, RuntimeInvalid> {
    return Effect.gen(function* () {
        const rawAddress = trimmed(input.env.get('NOMAD_ADDR'))
        if (rawAddress === '') {
            return yield* Effect.fail(
                new RuntimeInvalid({
                    reason: 'No Nomad configuration is present: set NOMAD_ADDR (for example http://nomad.service.consul:4646) and NOMAD_TOKEN when ACLs are enabled',
                })
            )
        }
        const address = parseRouteUrl(rawAddress)
        if (address === null) {
            return yield* Effect.fail(
                new RuntimeInvalid({
                    reason: `NOMAD_ADDR must be an absolute http/https URL without credentials (got '${rawAddress}')`,
                })
            )
        }

        const rawRouteBaseUrl = trimmed(input.env.get('NOMAD_ROUTE_BASE_URL'))
        let routeBaseUrl: string | null = null
        if (rawRouteBaseUrl !== '') {
            const parsed = parseRouteUrl(rawRouteBaseUrl)
            if (parsed === null) {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: `NOMAD_ROUTE_BASE_URL must be an absolute http/https URL without credentials (got '${rawRouteBaseUrl}')`,
                    })
                )
            }
            routeBaseUrl = withoutTrailingSlash(parsed)
        }

        const token = trimmed(input.env.get('NOMAD_TOKEN'))
        const namespace =
            trimmed(input.namespace ?? '') ||
            trimmed(input.env.get('NOMAD_NAMESPACE')) ||
            null
        const datacenter =
            trimmed(input.datacenter ?? '') ||
            trimmed(input.env.get('NOMAD_DATACENTER')) ||
            'dc1'
        return {
            address: withoutTrailingSlash(address),
            token: token === '' ? null : token,
            namespace,
            datacenter,
            routeBaseUrl,
        }
    })
}
