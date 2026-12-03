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

    it('adds the vault backend only when address and token are both set', () => {
        expect(
            defaultSecretProviders({ VAULT_ADDR: 'https://vault.test' }).map(
                (entry) => entry.id
            )
        ).toEqual(['env', 'file'])
        expect(
            defaultSecretProviders({ VAULT_TOKEN: 'token' }).map(
                (entry) => entry.id
            )
        ).toEqual(['env', 'file'])
        expect(
            defaultSecretProviders({
                VAULT_ADDR: 'https://vault.test',
                VAULT_TOKEN: 'token',
            }).map((entry) => entry.id)
        ).toEqual(['env', 'file', 'vault'])
    })

    it('adds the aws backend only when region and both credentials are set', () => {
        expect(
            defaultSecretProviders({
                AWS_REGION: 'eu-west-1',
                AWS_ACCESS_KEY_ID: 'access',
            }).map((entry) => entry.id)
        ).toEqual(['env', 'file'])
        expect(
            defaultSecretProviders({
                AWS_REGION: 'eu-west-1',
                AWS_ACCESS_KEY_ID: 'access',
                AWS_SECRET_ACCESS_KEY: 'secret',
                AWS_SESSION_TOKEN: 'session',
            }).map((entry) => entry.id)
        ).toEqual(['env', 'file', 'aws'])
    })

    it('adds every configured backend in a stable order', () => {
        const providers = defaultSecretProviders({
            DEPLOYER_GCP_PROJECT: 'regulated-prod',
            VAULT_ADDR: 'https://vault.test',
            VAULT_TOKEN: 'token',
            AWS_REGION: 'eu-west-1',
            AWS_ACCESS_KEY_ID: 'access',
            AWS_SECRET_ACCESS_KEY: 'secret',
        })
        expect(providers.map((entry) => entry.id)).toEqual([
            'env',
            'file',
            'gcp',
            'vault',
            'aws',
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

    it('refuses vault and aws references when their providers are not configured', async () => {
        const vaultError = await resolveSecretEnvironment(
            { API_TOKEN: 'secret://vault/prod/db#password' },
            defaultSecretProviders({})
        ).catch((caught: unknown) => caught)
        expect(vaultError).toBeInstanceOf(RuntimeInvalid)
        expect((vaultError as RuntimeInvalid).publicMessage()).toContain(
            "no provider 'vault'"
        )

        const awsError = await resolveSecretEnvironment(
            { API_TOKEN: 'secret://aws/prod/app#token' },
            defaultSecretProviders({})
        ).catch((caught: unknown) => caught)
        expect(awsError).toBeInstanceOf(RuntimeInvalid)
        expect((awsError as RuntimeInvalid).publicMessage()).toContain(
            "no provider 'aws'"
        )
    })
})
