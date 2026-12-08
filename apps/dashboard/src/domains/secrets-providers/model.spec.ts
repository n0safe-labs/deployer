import { describe, expect, it } from 'vitest'

import type {
    InfisicalSecretsProviderView,
    SecretsProviderHealth,
    VaultSecretsProviderView,
} from '@deployer/bff-contracts/modules/secrets-providers'

import {
    infisicalProviderDraft,
    providerDraftErrors,
    providerReference,
    providerReferenceProblem,
    providerStatusTone,
    providerStatusWord,
    providerUpdateFromDraft,
    rotationFromDraft,
    vaultProviderDraft,
} from './model'

const PEM = `-----BEGIN CERTIFICATE-----
MIIBszCCAVmgAwIBAgIUQ2VydGlmaWNhdGVFeGFtcGxlMAoGCCqGSM49BAMCMA0x
-----END CERTIFICATE-----`

const vaultView = (
    overrides: Partial<VaultSecretsProviderView> = {}
): VaultSecretsProviderView => ({
    type: 'vault',
    configured: true,
    enabled: true,
    name: 'vault',
    address: 'https://vault.test',
    namespace: 'platform',
    mount: 'secret',
    authMethod: 'token',
    roleId: null,
    hasToken: true,
    hasRoleSecretId: false,
    hasCaCertificate: true,
    insecure: false,
    configError: null,
    updatedAt: '2026-12-08T10:00:00.000Z',
    updatedBy: 'user-1',
    ...overrides,
})

const infisicalView = (
    overrides: Partial<InfisicalSecretsProviderView> = {}
): InfisicalSecretsProviderView => ({
    type: 'infisical',
    configured: true,
    enabled: true,
    name: 'infisical',
    siteUrl: 'https://infisical.test',
    projectId: 'project-1',
    environment: 'prod',
    authMethod: 'universal-auth',
    clientId: 'client-1',
    hasClientSecret: true,
    hasServiceToken: false,
    hasCaCertificate: false,
    insecure: false,
    configError: null,
    updatedAt: '2026-12-08T10:00:00.000Z',
    updatedBy: 'user-1',
    ...overrides,
})

const health = (
    overrides: Partial<SecretsProviderHealth> = {}
): SecretsProviderHealth => ({
    provider: 'vault',
    configured: true,
    enabled: true,
    ok: true,
    message: 'Connected to HashiCorp Vault 1.18.2',
    version: '1.18.2',
    latencyMs: 12,
    checkedAt: '2026-12-08T10:00:00.000Z',
    ...overrides,
})

describe('secrets-provider form model', () => {
    it('seeds the form with no credential but keeps the saved flags', () => {
        expect(vaultProviderDraft(vaultView())).toMatchObject({
            kind: 'vault',
            name: 'vault',
            token: '',
            hasToken: true,
            hasCaCertificate: true,
            clearToken: false,
        })
        expect(infisicalProviderDraft(infisicalView())).toMatchObject({
            kind: 'infisical',
            clientSecret: '',
            hasClientSecret: true,
        })
    })

    it('validates URLs, credentials, mount and CA with the runtime rules', () => {
        const errors = providerDraftErrors({
            ...vaultProviderDraft(vaultView()),
            address: 'ftp://vault.test',
            mount: '../secret',
            token: '',
            hasToken: false,
            caCertificate: 'not a certificate',
        })
        expect(errors.address).toMatch(/must use https/)
        expect(errors.mount).toMatch(/single path segment/)
        expect(errors.token).toMatch(/Enter the Vault token/)
        expect(errors.caCertificate).toMatch(/PEM/)
    })

    it('requires an AppRole secret id and an Infisical credential for the chosen method', () => {
        expect(
            providerDraftErrors({
                ...vaultProviderDraft(
                    vaultView({
                        authMethod: 'approle',
                        roleId: 'role-1',
                        hasToken: false,
                        hasRoleSecretId: false,
                    })
                ),
                authMethod: 'approle',
                roleId: 'role-1',
            })
        ).toMatchObject({ roleSecretId: expect.any(String) })

        expect(
            providerDraftErrors({
                ...infisicalProviderDraft(
                    infisicalView({
                        authMethod: 'service-token',
                        hasClientSecret: false,
                        hasServiceToken: false,
                    })
                ),
                authMethod: 'service-token',
            })
        ).toMatchObject({ serviceToken: expect.any(String) })
    })

    it('omits unchanged credentials, sends a replacement and a CA change', () => {
        const body = providerUpdateFromDraft({
            ...vaultProviderDraft(vaultView()),
            name: 'renamed',
            token: 'new-token',
            caCertificate: PEM,
        })
        expect(body).toMatchObject({
            type: 'vault',
            name: 'renamed',
            token: 'new-token',
            caCertificate: PEM,
        })
        const keep = providerUpdateFromDraft(vaultProviderDraft(vaultView()))
        expect(keep).not.toHaveProperty('token')
        expect(keep).not.toHaveProperty('caCertificate')
    })

    it('sends an explicit clear for a saved secret', () => {
        const body = providerUpdateFromDraft({
            ...vaultProviderDraft(vaultView()),
            clearCaCertificate: true,
        })
        expect(body).toMatchObject({ caCertificate: null })
    })

    it('builds a rotation only when a credential was typed', () => {
        expect(rotationFromDraft(vaultProviderDraft(vaultView()))).toBeNull()
        expect(
            rotationFromDraft({
                ...vaultProviderDraft(vaultView()),
                token: 'rotated',
            })
        ).toEqual({ type: 'vault', token: 'rotated' })
        expect(
            rotationFromDraft({
                ...infisicalProviderDraft(infisicalView()),
                clientSecret: 'rotated',
            })
        ).toEqual({ type: 'infisical', clientSecret: 'rotated' })
    })

    it('builds the exact reference grammar and explains a broken one', () => {
        expect(
            providerReference('vault', {
                mount: 'secret',
                path: '/prod/database',
                key: 'password',
            })
        ).toBe('vault://secret/prod/database#password')
        expect(
            providerReference('infisical', {
                path: '/prod/database',
                key: 'DATABASE_PASSWORD',
            })
        ).toBe('infisical://prod/database/DATABASE_PASSWORD')
        expect(providerReferenceProblem('vault://secret/prod#x')).toBeNull()
        expect(providerReferenceProblem('vault://secret#x')).toMatch(
            /vault:\/\/<mount>/
        )
    })

    it('maps health to a word and tone without claiming a disabled provider is live', () => {
        expect(providerStatusTone(health())).toBe('live')
        expect(providerStatusWord(health())).toBe('Connected')
        expect(providerStatusTone(health({ configured: false }))).toBe('idle')
        expect(providerStatusWord(health({ configured: false }))).toBe(
            'Not configured'
        )
        expect(providerStatusTone(health({ ok: false }))).toBe('fault')
        expect(providerStatusWord(health({ ok: false }))).toBe('Error')
    })
})
