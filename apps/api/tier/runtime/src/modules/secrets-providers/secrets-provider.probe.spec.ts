import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { vaultSecretsProviderConfigSchema } from '@deployer/runtime-contracts/modules/secrets-providers'

import { SecretsProviderProbe } from './secrets-provider.probe'

import type { ProviderHttpRequest, ProviderHttpResponse } from './provider-http'

const config = vaultSecretsProviderConfigSchema.parse({
    type: 'vault',
    enabled: true,
    name: 'vault',
    address: 'https://vault.test',
    mount: 'secret',
    authMethod: 'token',
    token: 'vault-token',
})

function response(status: number, body: unknown): ProviderHttpResponse {
    const text = JSON.stringify(body)
    return {
        ok: status >= 200 && status < 300,
        status,
        text: () => Promise.resolve(text),
    }
}

describe('SecretsProviderProbe client reuse', () => {
    it('reuses a client and its bounded value cache across references', async () => {
        const calls: ProviderHttpRequest[] = []
        const transport = vi.fn((request: ProviderHttpRequest) => {
            calls.push(request)
            return Promise.resolve(
                response(200, { data: { data: { password: 's3cret' } } })
            )
        })
        const probe = new SecretsProviderProbe.live(transport)
        const reference = {
            provider: 'vault' as const,
            mount: 'secret',
            path: 'prod/db',
            key: 'password',
        }

        await expect(
            Effect.runPromise(probe.resolve(config, reference))
        ).resolves.toBe('s3cret')
        await expect(
            Effect.runPromise(probe.resolve(config, reference))
        ).resolves.toBe('s3cret')
        expect(calls).toHaveLength(1)
    })

    it('uses a fresh client when the provider document changes', async () => {
        const calls: ProviderHttpRequest[] = []
        const transport = vi.fn((request: ProviderHttpRequest) => {
            calls.push(request)
            return Promise.resolve(
                response(200, { data: { data: { password: 's3cret' } } })
            )
        })
        const probe = new SecretsProviderProbe.live(transport)
        const reference = {
            provider: 'vault' as const,
            mount: 'secret',
            path: 'prod/db',
            key: 'password',
        }

        await Effect.runPromise(probe.resolve(config, reference))
        await Effect.runPromise(
            probe.resolve(
                vaultSecretsProviderConfigSchema.parse({
                    ...config,
                    token: 'rotated-token',
                }),
                reference
            )
        )
        expect(calls).toHaveLength(2)
    })
})
