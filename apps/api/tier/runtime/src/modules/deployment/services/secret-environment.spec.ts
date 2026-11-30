import { describe, expect, it } from 'vitest'

import type { SecretProvider } from '@deployer/capabilities'

import { RuntimeInvalid } from '../../../core/runtime.errors'

import {
    defaultSecretProviders,
    resolveSecretEnvironment,
} from './secret-environment'

const provider: SecretProvider = {
    id: 'env',
    resolve: (ref) => (ref.key === 'TOKEN' ? 'resolved-token' : null),
}

describe('resolveSecretEnvironment', () => {
    it('replaces a reference and leaves literal values alone', async () => {
        await expect(
            resolveSecretEnvironment(
                { API_TOKEN: 'secret://env/TOKEN', PORT: '8080' },
                [provider]
            )
        ).resolves.toEqual({ API_TOKEN: 'resolved-token', PORT: '8080' })
    })

    it('returns the map untouched when it holds no reference', async () => {
        const values = { PORT: '8080' }
        await expect(
            resolveSecretEnvironment(values, [provider])
        ).resolves.toBe(values)
    })

    it('refuses the deployment with the provider and key named', async () => {
        const error = await resolveSecretEnvironment(
            { API_TOKEN: 'secret://env/MISSING#2' },
            [provider]
        ).catch((caught: unknown) => caught)

        expect(error).toBeInstanceOf(RuntimeInvalid)
        const message = (error as RuntimeInvalid).publicMessage()
        expect(message).toContain("'API_TOKEN'")
        expect(message).toContain('secret://env/MISSING#2')
        expect(message).toContain("provider 'env'")
        expect(message).toContain("'MISSING'")
    })
})

describe('defaultSecretProviders', () => {
    it('provides the env and file backends', () => {
        const providers = defaultSecretProviders({})
        expect(providers.map((entry) => entry.id)).toEqual(['env', 'file'])
    })

    it('adds the gcp backend only when a project is configured', () => {
        const providers = defaultSecretProviders({
            DEPLOYER_GCP_PROJECT: 'regulated-prod',
        })
        expect(providers.map((entry) => entry.id)).toEqual([
            'env',
            'file',
            'gcp',
        ])
    })

    it('refuses a gcp reference with no credentials instead of starting blank', async () => {
        const error = await resolveSecretEnvironment(
            { API_TOKEN: 'secret://gcp/payments-token' },
            defaultSecretProviders({ DEPLOYER_GCP_PROJECT: 'regulated-prod' })
        ).catch((caught: unknown) => caught)

        expect(error).toBeInstanceOf(RuntimeInvalid)
        expect((error as RuntimeInvalid).publicMessage()).toContain(
            'GOOGLE_OAUTH_ACCESS_TOKEN'
        )
    })
})
