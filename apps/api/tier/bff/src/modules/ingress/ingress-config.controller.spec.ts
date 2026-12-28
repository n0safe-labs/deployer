import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { EffectHostShape } from '@deployer/nest-effect'
import { fleetInternalReadsContract } from '@deployer/fleet-contracts'
import { verifySystemActorClaim } from '@deployer/shared/core/modules/auth/system-actor/system-actor'
import { deriveIngressProviderToken } from '@deployer/shared/core/modules/platform-ingress/services/ingress-provider-token'

import { IngressConfigController } from './controllers/ingress-config.controller'

import type { PlatformSecretShape } from '@deployer/shared/core/modules/auth/orpc/secrets'
import type { PurposeSecretsShape } from '@deployer/shared/core/modules/node-state/purpose-secrets'
import type { ServiceClientRegistry } from '@deployer/shared/server'

const config = { http: { routers: {}, services: {} } }
const platformSecretValue = 'platform-secret'

function controller() {
    const ingressDynamicConfig = vi.fn((_input: Record<string, never>) =>
        Effect.succeed({ config })
    )
    const systemActorEffectFor = vi.fn(
        (_name: string, _contract: unknown, _token: string) => ({
            ingressDynamicConfig,
        })
    )
    const clients = {
        systemActorEffectFor,
    } as unknown as ServiceClientRegistry
    const secrets: PurposeSecretsShape = {
        get: (purpose) =>
            Effect.succeed(purpose === 'ingress' ? 's3cret' : null),
        accepted: (purpose) =>
            Effect.succeed(
                purpose === 'ingress' ? ['s3cret', 'older-s3cret'] : []
            ),
        ring: (purpose) =>
            Effect.succeed(
                purpose === 'ingress'
                    ? { generation: 1, current: 's3cret', previous: [] }
                    : null
            ),
    }
    const platformSecret: PlatformSecretShape = {
        get: () => Effect.succeed(platformSecretValue),
        accepted: () => Effect.succeed([platformSecretValue]),
    }
    const host = {
        runUnwrapped: (effect: Effect.Effect<unknown>) =>
            Effect.runPromise(effect),
    } as unknown as EffectHostShape
    const response = { status: vi.fn() }
    return {
        controller: new IngressConfigController(
            clients,
            secrets,
            platformSecret,
            host
        ),
        ingressDynamicConfig,
        systemActorEffectFor,
        response,
    }
}

describe('IngressConfigController', () => {
    it('serves the fleet-built dynamic configuration to an ingress presenting the derived token', async () => {
        const { controller: c, response, systemActorEffectFor } = controller()
        expect(
            await c.dynamicConfig(
                deriveIngressProviderToken('s3cret'),
                response
            )
        ).toBe(config)
        expect(response.status).not.toHaveBeenCalled()
        expect(systemActorEffectFor).toHaveBeenCalledWith(
            'fleet',
            fleetInternalReadsContract,
            expect.any(String)
        )
        const token = systemActorEffectFor.mock.calls[0]?.[2] ?? ''
        const claim = verifySystemActorClaim(
            token,
            platformSecretValue,
            'fleet'
        )
        expect(claim?.source).toBe('svc-bff')
    })

    it('still serves an ingress configured with the generation before a rotation', async () => {
        const { controller: c, response } = controller()
        expect(
            await c.dynamicConfig(
                deriveIngressProviderToken('older-s3cret'),
                response
            )
        ).toBe(config)
    })

    it('answers anyone else with a plain 401 without calling fleet', async () => {
        const { controller: c, response, systemActorEffectFor } = controller()
        expect(await c.dynamicConfig(undefined, response)).toEqual({
            error: 'invalid ingress token',
        })
        expect(await c.dynamicConfig('guess', response)).toEqual({
            error: 'invalid ingress token',
        })
        expect(response.status).toHaveBeenCalledWith(401)
        expect(systemActorEffectFor).not.toHaveBeenCalled()
    })
})
