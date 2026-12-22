import { describe, expect, it } from 'vitest'

import {
    buildCreateServiceAccountPayload,
    buildMintTokenPayload,
    buildRotateTokenPayload,
    canManageServiceAccounts,
    EMPTY_CREATE_SERVICE_ACCOUNT_FORM,
    EMPTY_MINT_TOKEN_FORM,
    EMPTY_ROTATE_TOKEN_FORM,
    isServiceAccountRole,
    SERVICE_ACCOUNT_ROLE_OPTIONS,
    serviceAccountExpiryLabel,
    serviceAccountRoleLabel,
    serviceAccountState,
    serviceAccountStateLabel,
    serviceAccountTokenState,
    serviceAccountTokenStateLabel,
    tokenRevealSummary,
    validateCreateServiceAccountForm,
    validateMintTokenForm,
    validateRotateTokenForm,
} from './service-accounts-model'

const now = new Date('2026-12-16T12:00:00Z')
const future = '2027-01-15T12:00:00Z'
const past = '2026-12-10T12:00:00Z'

describe('service account state and expiry labels', () => {
    it('derives active, revoked and expired account states', () => {
        const base = {
            status: 'active' as const,
            revokedAt: null,
            expiresAt: null,
        }
        expect(serviceAccountState(base, now)).toBe('active')
        expect(serviceAccountState({ ...base, expiresAt: future }, now)).toBe(
            'active'
        )
        expect(serviceAccountState({ ...base, expiresAt: past }, now)).toBe(
            'expired'
        )
        expect(
            serviceAccountState({ ...base, expiresAt: past }, new Date(past))
        ).toBe('expired')
        expect(
            serviceAccountState(
                {
                    ...base,
                    status: 'revoked',
                    revokedAt: past,
                    expiresAt: past,
                },
                now
            )
        ).toBe('revoked')
        expect(
            serviceAccountStateLabel({ ...base, expiresAt: past }, now)
        ).toBe('Expired')
    })

    it('derives token states from revocation and expiry', () => {
        expect(
            serviceAccountTokenState(
                { revokedAt: null, expiresAt: future },
                now
            )
        ).toBe('active')
        expect(
            serviceAccountTokenState(
                { revokedAt: past, expiresAt: future },
                now
            )
        ).toBe('revoked')
        expect(
            serviceAccountTokenState({ revokedAt: null, expiresAt: past }, now)
        ).toBe('expired')
        expect(
            serviceAccountTokenStateLabel(
                { revokedAt: past, expiresAt: future },
                now
            )
        ).toBe('Revoked')
    })

    it('words expiry relative to now, including never and invalid', () => {
        expect(serviceAccountExpiryLabel(null, now)).toBe('No expiry')
        expect(serviceAccountExpiryLabel('not-a-date', now)).toBe('Unknown')
        expect(serviceAccountExpiryLabel(future, now)).toBe(
            'Expires in 30 days'
        )
        expect(serviceAccountExpiryLabel('2026-12-17T12:00:00Z', now)).toBe(
            'Expires in 1 day'
        )
        expect(serviceAccountExpiryLabel(past, now)).toBe('Expired 6 days ago')
        expect(serviceAccountExpiryLabel('2026-12-16T11:00:00Z', now)).toBe(
            'Expired'
        )
    })
})

describe('service account capability and roles', () => {
    it('only treats canManage as permission to manage service accounts', () => {
        expect(canManageServiceAccounts({ canManage: true })).toBe(true)
        expect(canManageServiceAccounts({ canManage: false })).toBe(false)
        expect(canManageServiceAccounts(null)).toBe(false)
        expect(canManageServiceAccounts(undefined)).toBe(false)
    })

    it('offers labelled platform roles and rejects unknown values', () => {
        expect(
            SERVICE_ACCOUNT_ROLE_OPTIONS.map((option) => option.value)
        ).toEqual(['viewer', 'operator', 'admin', 'user'])
        for (const option of SERVICE_ACCOUNT_ROLE_OPTIONS) {
            expect(option.label).not.toBe('')
            expect(option.description).not.toBe('')
        }
        expect(isServiceAccountRole('viewer')).toBe(true)
        expect(isServiceAccountRole('operator')).toBe(true)
        expect(isServiceAccountRole('superAdmin')).toBe(false)
        expect(isServiceAccountRole('owner')).toBe(false)
        expect(serviceAccountRoleLabel('operator')).toBe('Operator')
        expect(serviceAccountRoleLabel('release-bot')).toBe('Release bot')
    })
})

describe('service account form payloads', () => {
    it('validates and builds a create payload with optional description and expiry', () => {
        expect(
            validateCreateServiceAccountForm(EMPTY_CREATE_SERVICE_ACCOUNT_FORM)
        ).toEqual({
            name: 'Enter a service account name',
        })
        const valid = {
            name: ' deploy-bot ',
            description: ' CI identity ',
            role: 'operator',
            expiresInDays: '30',
        }
        expect(validateCreateServiceAccountForm(valid)).toEqual({})
        expect(buildCreateServiceAccountPayload(valid)).toEqual({
            name: 'deploy-bot',
            description: 'CI identity',
            role: 'operator',
            expiresInDays: 30,
        })
        expect(
            buildCreateServiceAccountPayload({
                ...valid,
                description: '  ',
                expiresInDays: '',
            })
        ).toEqual({ name: 'deploy-bot', role: 'operator' })
        expect(
            validateCreateServiceAccountForm({
                ...valid,
                name: 'x'.repeat(81),
                description: 'd'.repeat(501),
                role: 'superAdmin',
                expiresInDays: '366',
            })
        ).toMatchObject({
            name: expect.any(String),
            description: expect.any(String),
            role: expect.any(String),
            expiresInDays: expect.any(String),
        })
    })

    it('validates mint and rotate payload bounds', () => {
        expect(validateMintTokenForm(EMPTY_MINT_TOKEN_FORM)).toEqual({})
        expect(buildMintTokenPayload(EMPTY_MINT_TOKEN_FORM)).toEqual({})
        expect(
            buildMintTokenPayload({ name: ' ci ', expiresInDays: '7' })
        ).toEqual({ name: 'ci', expiresInDays: 7 })
        expect(
            validateMintTokenForm({ name: 'x'.repeat(101), expiresInDays: '0' })
        ).toMatchObject({
            name: expect.any(String),
            expiresInDays: expect.any(String),
        })

        expect(validateRotateTokenForm(EMPTY_ROTATE_TOKEN_FORM)).toEqual({})
        expect(
            buildRotateTokenPayload({ overlapHours: '12', expiresInDays: '30' })
        ).toEqual({ overlapHours: 12, expiresInDays: 30 })
        expect(
            validateRotateTokenForm({
                overlapHours: '73',
                expiresInDays: '1.5',
            })
        ).toEqual({
            overlapHours: expect.any(String),
            expiresInDays: expect.any(String),
        })
    })
})

describe('token reveal-once summary', () => {
    it('carries the raw token and prefix with remember-once wording only', () => {
        const summary = tokenRevealSummary({
            token: 'dsa_raw-token-example',
            tokenId: 'tok-1',
            tokenPrefix: 'dsa_raw-toke',
        })
        expect(summary).toMatchObject({
            token: 'dsa_raw-token-example',
            tokenId: 'tok-1',
            tokenPrefix: 'dsa_raw-toke',
            title: 'Copy this token now',
        })
        expect(summary.body).toContain('shown once')
        expect(JSON.stringify(summary)).not.toContain('tokenHash')
        expect(JSON.stringify(summary)).not.toContain('sha256')
    })
})
