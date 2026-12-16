import { afterEach, describe, expect, it } from 'vitest'

import type { SecretProvider } from '@deployer/capabilities'

import { RuntimeInvalid } from '../../../../core/runtime.errors'
import {
    registerExternalSecretProviders,
    type ExternalSecretProvider,
} from '../../../secrets-providers/external-secret-reference'

import {
    classifySecretEnvironment,
    defaultSecretProviders,
    isSealedSecretReference,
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

describe('secret classification and sealed references', () => {
    it('classifies keys without leaking values and recognizes sealed references', () => {
        expect(isSealedSecretReference('${{secrets.api-token}}')).toBe(true)
        expect(isSealedSecretReference('secret://vault/prod/db')).toBe(true)
        expect(isSealedSecretReference('vault://secret/prod/db#password')).toBe(
            true
        )
        expect(isSealedSecretReference('plain-value')).toBe(false)
        const values = {
            API_TOKEN: '${{secrets.api-token}}',
            PUBLIC_URL: 'https://example.com',
            OTHER: 'value',
        }
        const classified = classifySecretEnvironment(values, {
            PUBLIC_URL: 'non-secret',
        })
        expect(classified).toEqual({
            API_TOKEN: 'sealed',
            PUBLIC_URL: 'non-secret',
            OTHER: 'secret',
        })
        expect(JSON.stringify(classified)).not.toContain('plain')
        expect(JSON.stringify(classified)).not.toContain('https://example.com')
    })

    it('skips non-secret keys while resolving secret and sealed references', async () => {
        const result = await resolveSecretEnvironment(
            {
                SECRET_VALUE: 'secret://env/TOKEN',
                NON_SECRET_REF: 'secret://env/TOKEN',
            },
            [provider],
            [],
            { classification: { NON_SECRET_REF: 'non-secret' } }
        )
        expect(result).toEqual({
            SECRET_VALUE: 'resolved-token',
            NON_SECRET_REF: 'secret://env/TOKEN',
        })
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

const external = (
    provider: 'vault' | 'infisical',
    resolve: ExternalSecretProvider['resolve']
): ExternalSecretProvider => ({ provider, resolve })

afterEach(() => {
    registerExternalSecretProviders([])
})

describe('resolveSecretEnvironment — managed providers', () => {
    it('resolves vault:// and infisical:// references into the runtime env', async () => {
        await expect(
            resolveSecretEnvironment(
                {
                    DB_PASSWORD: 'vault://secret/prod/database#password',
                    API_TOKEN: 'infisical://prod/api/API_TOKEN',
                    PORT: '8080',
                },
                [],
                [
                    external('vault', (ref) =>
                        Promise.resolve(
                            ref.provider === 'vault'
                                ? `vault:${ref.path}:${ref.key}`
                                : null
                        )
                    ),
                    external('infisical', (ref) =>
                        Promise.resolve(
                            ref.provider === 'infisical'
                                ? `infisical:${ref.path}:${ref.key}`
                                : null
                        )
                    ),
                ]
            )
        ).resolves.toEqual({
            DB_PASSWORD: 'vault:prod/database:password',
            API_TOKEN: 'infisical:/prod/api:API_TOKEN',
            PORT: '8080',
        })
    })

    it('refuses a managed reference when no provider is registered', async () => {
        const error = await resolveSecretEnvironment(
            { DB_PASSWORD: 'vault://secret/prod/database#password' },
            [],
            []
        ).catch((caught: unknown) => caught)
        expect(error).toBeInstanceOf(RuntimeInvalid)
        const message = (error as RuntimeInvalid).publicMessage()
        expect(message).toContain("'DB_PASSWORD'")
        expect(message).toContain('vault://secret/prod/database#password')
        expect(message).toContain("no 'vault' provider is configured")
    })

    it('refuses a missing key instead of blanking the variable', async () => {
        const error = await resolveSecretEnvironment(
            { DB_PASSWORD: 'vault://secret/prod/database#password' },
            [],
            [external('vault', () => Promise.resolve(null))]
        ).catch((caught: unknown) => caught)
        expect(error).toBeInstanceOf(RuntimeInvalid)
        expect((error as RuntimeInvalid).publicMessage()).toContain(
            "provider 'vault' has no such key"
        )
    })

    it('includes a provider failure without leaking a secret', async () => {
        const error = await resolveSecretEnvironment(
            { DB_PASSWORD: 'infisical://prod/database/DATABASE_PASSWORD' },
            [],
            [
                external('infisical', () =>
                    Promise.reject(
                        new Error('infisical: key was refused (HTTP 403)')
                    )
                ),
            ]
        ).catch((caught: unknown) => caught)
        expect(error).toBeInstanceOf(RuntimeInvalid)
        const message = (error as RuntimeInvalid).publicMessage()
        expect(message).toContain("provider 'infisical' failed")
        expect(message).toContain('HTTP 403')
        expect(message).not.toContain('hunter2')
    })

    it('leaves a string that merely starts with a scheme as a literal', async () => {
        const values = { NOTE: 'vault://not a reference' }
        await expect(resolveSecretEnvironment(values, [], [])).resolves.toBe(
            values
        )
    })

    it('uses the process-wide registry the providers module installs', async () => {
        registerExternalSecretProviders([
            external('vault', () => Promise.resolve('registered-value')),
        ])
        await expect(
            resolveSecretEnvironment(
                { DB_PASSWORD: 'vault://secret/prod/database#password' },
                []
            )
        ).resolves.toEqual({ DB_PASSWORD: 'registered-value' })
    })
})

describe('resolveSecretEnvironment — build secrets', () => {
    it('resolves a build-secret map before the job payload is sealed', async () => {
        const buildSecrets = {
            NPM_TOKEN: 'vault://secret/build/npm#token',
            OTHER: 'literal',
        }
        await expect(
            resolveSecretEnvironment(
                buildSecrets,
                [],
                [external('vault', () => Promise.resolve('npm_live_token'))]
            )
        ).resolves.toEqual({
            NPM_TOKEN: 'npm_live_token',
            OTHER: 'literal',
        })
    })

    it('fails the build instead of mounting a reference literal', async () => {
        const error = await resolveSecretEnvironment(
            { NPM_TOKEN: 'vault://secret/build/npm#token' },
            [],
            []
        ).catch((caught: unknown) => caught)
        expect(error).toBeInstanceOf(RuntimeInvalid)
        expect((error as RuntimeInvalid).publicMessage()).toContain(
            'vault://secret/build/npm#token'
        )
    })
})
