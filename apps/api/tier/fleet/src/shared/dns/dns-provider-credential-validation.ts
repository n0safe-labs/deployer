/**
 * Live credential verification for DNS providers. Validation always runs BEFORE a provider row is
 * created or replaced, so a rejected credential changes nothing; refusal messages never carry the
 * secret value.
 */
import { Cloudflare } from 'cloudflare'
import { Effect } from 'effect'

import { attempt } from '@deployer/shared/core/utils/effects'

import { FleetInvalid, FleetUpstreamFailed } from '@/core/fleet.errors'

import { signAwsRequest } from '../../modules/providers/dns/route53/services/route53-sigv4'

import { redactSecrets } from './dns-provider-capabilities'

const describe = (error: unknown): string =>
    error instanceof Error ? error.message : String(error)

/** Verify a Cloudflare API token is active. Rejects with FleetInvalid on any failure. */
export function verifyCloudflareToken(
    apiToken: string
): Effect.Effect<void, FleetInvalid> {
    const client = new Cloudflare({ apiToken })
    return attempt(() => client.user.tokens.verify()).pipe(
        Effect.catch((error) =>
            Effect.fail(
                new FleetInvalid({
                    reason: `Invalid Cloudflare API token: ${redactSecrets(describe(error), [apiToken])}`,
                })
            )
        ),
        Effect.flatMap((verify) =>
            verify.status === 'active'
                ? Effect.void
                : Effect.fail(
                      new FleetInvalid({
                          reason: `Cloudflare token status is "${verify.status}" — expected "active"`,
                      })
                  )
        )
    )
}

export type Route53CredentialProbeInput = {
    readonly accessKeyId: string
    readonly secretAccessKey: string
    readonly sessionToken?: string | null | undefined
    readonly region?: string | null | undefined
    readonly endpoint?: string | null | undefined
}

/**
 * Verify Route 53 credentials by listing hosted zones (one item). A 4xx refusal is an invalid
 * credential (FleetInvalid); an unreachable/5xx upstream is FleetUpstreamFailed. The secret access
 * key is redacted from every message.
 */
export function verifyRoute53Credentials(
    input: Route53CredentialProbeInput,
    http: typeof fetch = fetch
): Effect.Effect<void, FleetInvalid | FleetUpstreamFailed> {
    return Effect.gen(function* () {
        const endpoint =
            input.endpoint?.trim() ?? 'https://route53.amazonaws.com'
        const url = new URL(
            `${endpoint.replace(/\/$/, '')}/2013-04-01/hostedzone`
        )
        url.searchParams.set('maxitems', '1')
        const headers = signAwsRequest({
            method: 'GET',
            url,
            body: '',
            credentials: {
                accessKeyId: input.accessKeyId,
                secretAccessKey: input.secretAccessKey,
                ...(input.sessionToken
                    ? { sessionToken: input.sessionToken }
                    : {}),
            },
            ...(input.region ? { region: input.region } : {}),
        })
        const secretValues = [
            input.accessKeyId,
            input.secretAccessKey,
            input.sessionToken,
        ]
        const response = yield* attempt(() =>
            http(url, { method: 'GET', headers })
        ).pipe(
            Effect.mapError(
                (error) =>
                    new FleetUpstreamFailed({
                        reason: `Could not reach Route 53 to verify credentials: ${redactSecrets(describe(error), secretValues)}`,
                        cause: error,
                    })
            )
        )
        const text = yield* attempt(() => response.text()).pipe(
            Effect.mapError(
                (error) =>
                    new FleetUpstreamFailed({
                        reason: `Could not read Route 53 verification response: ${redactSecrets(describe(error), secretValues)}`,
                        cause: error,
                    })
            )
        )
        if (response.status >= 400) {
            const detail = redactSecrets(text, secretValues).slice(0, 300)
            if (response.status >= 500) {
                return yield* new FleetUpstreamFailed({
                    reason: `Route 53 verification failed (HTTP ${String(response.status)}): ${detail}`,
                })
            }
            return yield* new FleetInvalid({
                reason: `Route 53 rejected the credentials (HTTP ${String(response.status)}): ${detail}`,
            })
        }
    })
}
