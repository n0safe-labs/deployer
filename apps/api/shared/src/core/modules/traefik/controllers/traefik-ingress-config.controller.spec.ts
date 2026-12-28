import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { EffectHostShape } from '@deployer/nest-effect'

import { deriveIngressProviderToken } from '../../platform-ingress/services/ingress-provider-token'

import { TraefikIngressConfigController } from './traefik-ingress-config.controller'

import type { PurposeSecretsShape } from '../../node-state/purpose-secrets'
import type { TraefikIngressConfigServiceShape } from '../services/traefik-ingress-config/traefik-ingress-config.service'

const config = { http: { routers: {}, services: {} } }

function controller() {
    const service = {
        buildDynamicConfig: vi.fn(() => Effect.succeed(config)),
    } as unknown as TraefikIngressConfigServiceShape
    const accepted = vi.fn((purpose: string) =>
        Effect.succeed(purpose === 'ingress' ? ['s3cret', 'older-s3cret'] : [])
    )
    const secrets: PurposeSecretsShape = {
        get: (purpose) =>
            Effect.succeed(purpose === 'ingress' ? 's3cret' : null),
        accepted,
        ring: (purpose) =>
            Effect.succeed(
                purpose === 'ingress'
                    ? { generation: 1, current: 's3cret', previous: [] }
                    : null
            ),
    }
    const host = {
        runUnwrapped: (effect: Effect.Effect<unknown>) =>
            Effect.runPromise(effect),
    } as unknown as EffectHostShape
    const response = { status: vi.fn() }
    return {
        controller: new TraefikIngressConfigController(service, secrets, host),
        service,
        response,
        accepted,
    }
}

describe('TraefikIngressConfigController', () => {
    it('serves the dynamic configuration to an ingress presenting the derived token', async () => {
        const { controller: c, response, accepted } = controller()
        expect(
            await c.dynamicConfig(
                deriveIngressProviderToken('s3cret'),
                response
            )
        ).toBe(config)
        expect(accepted).toHaveBeenCalledWith('ingress')
        expect(response.status).not.toHaveBeenCalled()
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

    it('answers anyone else with a plain 401: the endpoint is reachable through Traefik itself', async () => {
        const { controller: c, service, response } = controller()
        expect(await c.dynamicConfig(undefined, response)).toEqual({
            error: 'invalid ingress token',
        })
        expect(await c.dynamicConfig('guess', response)).toEqual({
            error: 'invalid ingress token',
        })
        expect(response.status).toHaveBeenCalledWith(401)
        expect(service.buildDynamicConfig).not.toHaveBeenCalled()
    })
})
