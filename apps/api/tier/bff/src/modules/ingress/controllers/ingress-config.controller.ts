/**
 * The endpoint every ingress task polls for its routes (Traefik HTTP provider).
 *
 * Authenticates the derived ingress token first, then reads the already-built dynamic
 * configuration from fleet through the signed internal-reads contract. The BFF does not
 * read the fleet-owned Traefik tables or build the config itself.
 */

import { Controller, Get, Headers, Inject, Res } from '@nestjs/common'
import { Effect } from 'effect'

import { EffectHost, type EffectHostShape } from '@deployer/nest-effect'
import { fleetInternalReadsContract } from '@deployer/fleet-contracts'
import {
    PlatformSecret,
    type PlatformSecretShape,
} from '@deployer/shared/core/modules/auth/orpc/secrets'
import { signSystemActorClaim } from '@deployer/shared/core/modules/auth/system-actor/system-actor'
import {
    PurposeSecrets,
    type PurposeSecretsShape,
} from '@deployer/shared/core/modules/node-state/purpose-secrets'
import {
    INGRESS_TOKEN_HEADER,
    ingressTokenMatches,
    requireIngressSecret,
    TRAEFIK_CONFIG_PATH,
} from '@deployer/shared/core/modules/platform-ingress/services/ingress-provider-token'
import { ServiceClientRegistry } from '@deployer/shared/server'

import type { LaneTraefikConfig } from '@deployer/shared/core/modules/platform-ingress/services/lane-traefik-config/lane-traefik-config'
import type { Response } from 'express'

@Controller()
export class IngressConfigController {
    constructor(
        @Inject(ServiceClientRegistry)
        private readonly clients: ServiceClientRegistry,
        @Inject(PurposeSecrets) private readonly secrets: PurposeSecretsShape,
        @Inject(PlatformSecret)
        private readonly platformSecret: PlatformSecretShape,
        @Inject(EffectHost) private readonly host: EffectHostShape
    ) {}

    @Get(TRAEFIK_CONFIG_PATH)
    async dynamicConfig(
        @Headers(INGRESS_TOKEN_HEADER.toLowerCase()) token: string | undefined,
        @Res({ passthrough: true }) response: Pick<Response, 'status'>
    ): Promise<LaneTraefikConfig | { error: string }> {
        const { clients, secrets, platformSecret } = this
        const program = Effect.gen(function* () {
            // A node with no ingress purpose secret fails loudly: an ingress poll must never be accepted against an empty key.
            const accepted = (yield* secrets.accepted('ingress')).map(
                (secret) => requireIngressSecret(secret)
            )
            if (accepted.length === 0) requireIngressSecret(null)
            // Traefik sends the token of the generation it was last configured with: any accepted one is good.
            if (
                !accepted.some((secret) =>
                    ingressTokenMatches(token, secret)
                )
            ) {
                return { ok: false as const }
            }
            const secret = yield* platformSecret.get()
            if (secret === null || secret.trim() === '') {
                return yield* Effect.fail(
                    new Error(
                        'the platform secret is not configured, so fleet cannot be asked for the ingress configuration'
                    )
                )
            }
            const claim = signSystemActorClaim(
                { source: 'svc-bff', aud: 'fleet' },
                secret
            )
            const fleet = clients.systemActorEffectFor(
                'fleet',
                fleetInternalReadsContract,
                claim
            )
            const { config } = yield* fleet.ingressDynamicConfig({})
            return { ok: true as const, config }
        })
        return this.host.runUnwrapped(
            program.pipe(
                Effect.map((result) => {
                    if (!result.ok) {
                        response.status(401)
                        return { error: 'invalid ingress token' }
                    }
                    return result.config as LaneTraefikConfig
                })
            )
        )
    }
}
