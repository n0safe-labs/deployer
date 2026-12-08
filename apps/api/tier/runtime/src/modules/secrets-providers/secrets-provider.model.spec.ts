import { beforeAll, describe, expect, it } from 'vitest'

import { configureSchemaCodecs } from '@deployer/nest-schema/codecs/codec-registry'
import {
    infisicalExternalSecretReference,
    infisicalSecretsProviderConfigSchema,
    parseExternalSecretReference,
    parseInfisicalExternalSecretReference,
    parseSecretsProviderUrl,
    parseVaultExternalSecretReference,
    secretsProviderCaProblem,
    vaultExternalSecretReference,
    vaultSecretsProviderConfigSchema,
} from '@deployer/runtime-contracts/modules/secrets-providers'

import {
    mergeSecretsProviderUpdate,
    openSecretsProvider,
    rotateSecretsProvider,
    sealSecretsProvider,
    secretsProviderView,
} from './secrets-provider.model'

beforeAll(() => {
    configureSchemaCodecs({
        sealing: {
            seal: (plaintext) =>
                `enc:v1:${Buffer.from(plaintext).toString('base64')}`,
            open: (stored) =>
                Buffer.from(stored.slice('enc:v1:'.length), 'base64').toString(
                    'utf8'
                ),
        },
    })
})

const PEM = `-----BEGIN CERTIFICATE-----
MIIBszCCAVmgAwIBAgIUQ2VydGlmaWNhdGVFeGFtcGxlMAoGCCqGSM49BAMCMA0x
-----END CERTIFICATE-----`

const vaultConfig = vaultSecretsProviderConfigSchema.parse({
    type: 'vault',
    enabled: true,
    name: 'prod-vault',
    address: 'https://vault.example.com:8200/',
    namespace: 'platform',
    mount: 'secret',
    authMethod: 'token',
    token: 'hunter2',
    roleId: null,
    roleSecretId: null,
    caCertificate: PEM,
})

const infisicalConfig = infisicalSecretsProviderConfigSchema.parse({
    type: 'infisical',
    enabled: true,
    name: 'prod-infisical',
    siteUrl: 'https://app.infisical.com/',
    projectId: 'project-1',
    environment: 'prod',
    authMethod: 'universal-auth',
    clientId: 'client-1',
    clientSecret: 'client-secret',
    serviceToken: null,
    caCertificate: null,
})

describe('provider URL and CA validation', () => {
    it('normalizes an origin and allows an optional path prefix', () => {
        expect(
            parseSecretsProviderUrl(
                'https://vault.example.com:8200/prefix/',
                'vault'
            )
        ).toEqual({
            url: 'https://vault.example.com:8200/prefix',
            problem: null,
        })
    })

    it('rejects embedded credentials, a query, a fragment and a bad scheme', () => {
        for (const value of [
            'ftp://vault.example.com',
            'https://user:pass@vault.example.com',
            'https://vault.example.com?x=1',
            'https://vault.example.com#frag',
            '',
        ]) {
            expect(
                parseSecretsProviderUrl(value, 'vault').problem
            ).not.toBeNull()
        }
    })

    it('accepts a PEM bundle and rejects malformed material', () => {
        expect(secretsProviderCaProblem(null)).toBeNull()
        expect(secretsProviderCaProblem(PEM)).toBeNull()
        expect(secretsProviderCaProblem('not a certificate')).toMatch(/PEM/)
        expect(
            secretsProviderCaProblem(`${PEM}\ntrailing text that is not PEM`)
        ).toMatch(/outside/)
    })
})

describe('external reference grammar', () => {
    it('parses vault://mount/path#field', () => {
        expect(
            parseVaultExternalSecretReference(
                'vault://secret/prod/database#password'
            )
        ).toEqual({
            provider: 'vault',
            mount: 'secret',
            path: 'prod/database',
            key: 'password',
        })
    })

    it('refuses a vault reference without a mount, path or field', () => {
        for (const value of [
            'vault://secret#password',
            'vault://secret/prod#',
            'vault://secret/../prod#password',
            'vault://secret/prod#pass word',
        ]) {
            expect(parseVaultExternalSecretReference(value)).toBeNull()
        }
    })

    it('parses infisical://path/key and the root form', () => {
        expect(
            parseInfisicalExternalSecretReference(
                'infisical://prod/database/DATABASE_PASSWORD'
            )
        ).toEqual({
            provider: 'infisical',
            path: '/prod/database',
            key: 'DATABASE_PASSWORD',
        })
        expect(
            parseInfisicalExternalSecretReference(
                'infisical://DATABASE_PASSWORD'
            )
        ).toEqual({
            provider: 'infisical',
            path: '/',
            key: 'DATABASE_PASSWORD',
        })
    })

    it('formats references round-trip and leaves a literal alone', () => {
        const vault = vaultExternalSecretReference({
            mount: 'secret',
            path: '/prod/database',
            key: 'password',
        })
        expect(vault).toBe('vault://secret/prod/database#password')
        expect(parseExternalSecretReference(vault)).not.toBeNull()
        const infisical = infisicalExternalSecretReference({
            path: '/prod/database',
            key: 'DB_TOKEN',
        })
        expect(infisical).toBe('infisical://prod/database/DB_TOKEN')
        expect(parseExternalSecretReference('postgres://db')).toBeNull()
    })
})

describe('sealing, redaction and merging', () => {
    it('seals credentials and never includes plaintext in the stored JSON', () => {
        const stored = sealSecretsProvider(vaultConfig)
        const json = JSON.stringify(stored)
        expect(json).not.toContain('hunter2')
        if (stored.type !== 'vault') throw new Error('expected vault document')
        expect(stored.token).toMatch(/^enc:v1:/)
        expect(openSecretsProvider(stored)).toMatchObject({
            token: 'hunter2',
            namespace: 'platform',
            mount: 'secret',
        })
    })

    it('reports presence flags without decrypting or returning a credential', () => {
        const view = secretsProviderView('vault', {
            state: 'ready',
            stored: sealSecretsProvider(vaultConfig),
            updatedAt: '2026-12-08T10:00:00.000Z',
            updatedBy: 'user-1',
        })
        expect(view).toMatchObject({
            configured: true,
            hasToken: true,
            hasRoleSecretId: false,
            hasCaCertificate: true,
            insecure: false,
        })
        expect(JSON.stringify(view)).not.toContain('hunter2')
    })

    it('keeps an omitted credential, replaces a string and accepts a clear when the auth method allows it', () => {
        const kept = mergeSecretsProviderUpdate(vaultConfig, {
            type: 'vault',
            enabled: true,
            name: 'renamed',
            address: 'https://vault.example.com:8200',
            mount: 'secret',
            authMethod: 'token',
        })
        expect(kept).toMatchObject({ name: 'renamed', token: 'hunter2' })

        const replaced = mergeSecretsProviderUpdate(vaultConfig, {
            type: 'vault',
            enabled: true,
            name: 'prod-vault',
            address: 'https://vault.example.com:8200',
            mount: 'secret',
            authMethod: 'token',
            token: 'rotated-token',
        })
        expect(replaced).toMatchObject({ token: 'rotated-token' })

        const approle = mergeSecretsProviderUpdate(vaultConfig, {
            type: 'vault',
            enabled: true,
            name: 'prod-vault',
            address: 'https://vault.example.com:8200',
            mount: 'secret',
            authMethod: 'approle',
            roleId: 'role-1',
            token: null,
            roleSecretId: 'secret-id',
        })
        expect(approle).toMatchObject({
            authMethod: 'approle',
            token: null,
            roleId: 'role-1',
            roleSecretId: 'secret-id',
        })
    })

    it('refuses to clear the only credential for the selected auth method', () => {
        expect(() =>
            mergeSecretsProviderUpdate(vaultConfig, {
                type: 'vault',
                enabled: true,
                name: 'prod-vault',
                address: 'https://vault.example.com:8200',
                mount: 'secret',
                authMethod: 'token',
                token: null,
            })
        ).toThrow(/token is required/i)
    })

    it('keeps an omitted Infisical client secret and rotates it explicitly', () => {
        const kept = mergeSecretsProviderUpdate(infisicalConfig, {
            type: 'infisical',
            enabled: true,
            name: 'prod-infisical',
            siteUrl: 'https://app.infisical.com',
            projectId: 'project-1',
            environment: 'prod',
            authMethod: 'universal-auth',
            clientId: 'client-1',
        })
        expect(kept).toMatchObject({ clientSecret: 'client-secret' })

        const rotated = rotateSecretsProvider(infisicalConfig, {
            type: 'infisical',
            clientSecret: 'new-secret',
        })
        expect(rotated).toMatchObject({ clientSecret: 'new-secret' })
        const stored = sealSecretsProvider(rotated)
        if (stored.type !== 'infisical') {
            throw new Error('expected infisical document')
        }
        expect(stored.clientSecret).toMatch(/^enc:v1:/)
    })
})
