import { describe, expect, it } from 'vitest'

import type {
    SecretLease,
    SecretRotationHealth,
    SecretRotationPolicy,
} from '@deployer/bff-contracts/modules/secret-rotation/secret-rotation'

import {
    emptyPolicyForm,
    formHasErrors,
    healthModel,
    HEALTH_STATUS,
    isConflictError,
    leaseRevealAvailability,
    LEASE_STATUS,
    POLICY_STATUS,
    policyCreateInput,
    policyFormErrors,
    policyFormFromPolicy,
    policyUpdateInput,
    revealErrorKind,
    RUN_STATUS,
    runDetailSummary,
    targetRefFieldKeys,
    targetRefSummary,
    TARGET_REF_FIELDS,
    unsupportedTargetKindNote,
} from './model'

const POLICY: SecretRotationPolicy = {
    id: '11111111-1111-4111-8111-111111111111',
    organizationId: 'org-1',
    name: 'database-password',
    targetKind: 'environment_variable',
    targetRef: {
        projectId: 'project-1',
        environmentId: 'env-1',
        variableId: 'var-1',
    },
    intervalSeconds: 3600,
    leaseTtlSeconds: 0,
    status: 'active',
    enabled: true,
    lastRotatedAt: null,
    nextRotationAt: null,
    lastOutcome: null,
    unsupportedReason: null,
    createdBy: 'user-1',
    createdAt: '2026-12-15T09:00:00.000Z',
    updatedAt: '2026-12-15T09:00:00.000Z',
    rowVersion: 4,
}

const LEASE: SecretLease = {
    id: '22222222-2222-4222-8222-222222222222',
    policyId: POLICY.id,
    organizationId: 'org-1',
    targetKind: 'api_key',
    status: 'active',
    issuedAt: '2026-12-15T09:00:00.000Z',
    expiresAt: '2026-12-15T10:00:00.000Z',
    rotatedAt: null,
    revokedAt: null,
    lastError: null,
    hasCredential: true,
    revealedAt: null,
    createdAt: '2026-12-15T09:00:00.000Z',
}

describe('status words and tones', () => {
    it('never paints unsupported or failed states as live', () => {
        expect(POLICY_STATUS.unsupported.tone).not.toBe('live')
        expect(POLICY_STATUS.active.tone).toBe('live')
        expect(POLICY_STATUS.paused.tone).toBe('idle')
        expect(RUN_STATUS.failed.tone).not.toBe('live')
        expect(RUN_STATUS.unsupported.tone).not.toBe('live')
        expect(RUN_STATUS.running.tone).toBe('motion')
        expect(LEASE_STATUS.rotation_failed.tone).toBe('fault')
        expect(LEASE_STATUS.revoked.tone).toBe('idle')
    })

    it('keeps scheduler health honest and never defaults to healthy', () => {
        expect(HEALTH_STATUS.healthy).toMatchObject({
            tone: 'live',
            word: 'Healthy',
        })
        expect(HEALTH_STATUS.stale.tone).toBe('fault')
        expect(HEALTH_STATUS.never_ran.tone).toBe('idle')
        expect(healthModel(null)).toBeNull()
    })

    it('uses the server status and reason for health', () => {
        const stale: SecretRotationHealth = {
            status: 'stale',
            reason: 'lease expired',
            leaseOwner: 'runtime-1',
            leaseExpiresAt: '2026-12-15T09:00:00.000Z',
            lastTickAt: '2026-12-15T08:55:00.000Z',
            lastSuccessAt: null,
            lastError: null,
            graceSeconds: 300,
            overduePolicies: 2,
            stalePolicies: 1,
        }
        expect(healthModel(stale)).toMatchObject({
            tone: 'fault',
            word: 'Stale',
            reason: 'lease expired',
        })
        expect(
            healthModel({
                ...stale,
                status: 'never_ran',
                reason: null,
            })
        ).toMatchObject({ tone: 'idle', word: 'Never ran' })
    })
})

describe('target reference fields', () => {
    it('maps the ids each target kind needs', () => {
        expect(targetRefFieldKeys('environment_variable')).toEqual([
            'projectId',
            'environmentId',
            'variableId',
        ])
        expect(targetRefFieldKeys('api_key')).toEqual(['apiKeyId'])
        expect(targetRefFieldKeys('managed_database_user')).toEqual([
            'databaseId',
        ])
        expect(targetRefFieldKeys('provider_credential')).toEqual([
            'provider',
            'credentialRef',
        ])
        expect(TARGET_REF_FIELDS.environment_variable[0]).toMatchObject({
            key: 'projectId',
        })
    })

    it('summarises only the fields of the selected kind', () => {
        expect(
            targetRefSummary('api_key', {
                apiKeyId: 'key-1',
                unrelated: 'ignored',
            })
        ).toBe('apiKeyId=key-1')
        expect(targetRefSummary('api_key', {})).toBeNull()
    })
})

describe('policy form validation and serialization', () => {
    it('requires a name, valid interval, valid lease TTL and target refs', () => {
        const form = {
            ...emptyPolicyForm(),
            name: '',
            intervalSeconds: '30',
            leaseTtlSeconds: '-1',
        }
        const errors = policyFormErrors(form)
        expect(errors).toMatchObject({
            name: 'Enter a policy name.',
            intervalSeconds: 'Use a whole number from 60 to 31536000 seconds.',
            leaseTtlSeconds: 'Use a whole number from 0 to 31536000 seconds.',
        })
        expect(errors.targetRef?.projectId).toBeTruthy()
        expect(errors.targetRef?.variableId).toBeTruthy()
        expect(formHasErrors(errors)).toBe(true)
    })

    it('rejects a malformed interval and overlong name', () => {
        const errors = policyFormErrors({
            ...emptyPolicyForm('api_key'),
            name: 'x'.repeat(81),
            targetRef: { apiKeyId: 'key-1' },
            intervalSeconds: '1.5',
            leaseTtlSeconds: '',
        })
        expect(errors.name).toBe('Use 80 characters or fewer.')
        expect(errors.intervalSeconds).toBeTruthy()
        expect(errors.leaseTtlSeconds).toBeTruthy()
    })

    it('builds create and update payloads from the form', () => {
        const form = {
            ...emptyPolicyForm('managed_database_user'),
            name: '  db-user  ',
            targetRef: { databaseId: ' db-1 ' },
            intervalSeconds: '120',
            leaseTtlSeconds: '600',
            enabled: false,
        }
        expect(formHasErrors(policyFormErrors(form))).toBe(false)
        expect(policyCreateInput(form)).toEqual({
            name: 'db-user',
            targetKind: 'managed_database_user',
            targetRef: { databaseId: 'db-1' },
            intervalSeconds: 120,
            leaseTtlSeconds: 600,
            enabled: false,
        })
        expect(policyUpdateInput(form, 4)).toEqual({
            name: 'db-user',
            intervalSeconds: 120,
            leaseTtlSeconds: 600,
            enabled: false,
            rowVersion: 4,
        })
    })

    it('seeds the edit form from a policy and keeps its row version for update', () => {
        const form = policyFormFromPolicy(POLICY)
        expect(form).toEqual({
            name: 'database-password',
            targetKind: 'environment_variable',
            targetRef: {
                projectId: 'project-1',
                environmentId: 'env-1',
                variableId: 'var-1',
            },
            intervalSeconds: '3600',
            leaseTtlSeconds: '0',
            enabled: true,
        })
        expect(policyUpdateInput(form, POLICY.rowVersion).rowVersion).toBe(4)
    })

    it('explains provider credentials through the provider write dependency', () => {
        const note = unsupportedTargetKindNote('provider_credential')
        expect(note).toContain('Vault or Infisical')
        expect(note).toContain('manual')
        expect(note).not.toContain('not rotated automatically')
        expect(unsupportedTargetKindNote('api_key')).toBeNull()
    })
})

describe('lease reveal availability', () => {
    it('offers reveal only for an unrevealed lease with a credential', () => {
        expect(leaseRevealAvailability(LEASE)).toBe('available')
        expect(
            leaseRevealAvailability({ hasCredential: true, revealedAt: 'now' })
        ).toBe('revealed')
        expect(
            leaseRevealAvailability({ hasCredential: false, revealedAt: null })
        ).toBe('none')
    })
})

describe('run detail summary', () => {
    it('whitelists operational fields and ignores credential material', () => {
        expect(
            runDetailSummary({
                trigger: 'manual',
                adapter: 'identity',
                notified: false,
                credential: 'secret-value',
                token: 'another-secret',
                password: 'hunter2',
                targetRef: { apiKeyId: 'key-1' },
            })
        ).toBe('trigger: manual · adapter: identity · notified: false')
    })

    it('returns nothing when only unsafe fields are present', () => {
        expect(
            runDetailSummary({
                credential: 'secret-value',
                secret: 's',
                password: 'p',
            })
        ).toBeNull()
        expect(runDetailSummary({})).toBeNull()
    })
})

describe('typed reveal errors', () => {
    it('distinguishes step-up required, unavailable, forbidden and second reveal', () => {
        expect(
            revealErrorKind({
                code: 'FORBIDDEN',
                message:
                    'Revealing a rotated credential needs a passkey step-up. Verify your identity and retry.',
            })
        ).toBe('step_up_required')
        expect(
            revealErrorKind({
                code: 'FAILED_DEPENDENCY',
                status: 424,
                message: 'identity unavailable',
            })
        ).toBe('step_up_unavailable')
        expect(revealErrorKind({ status: 424 })).toBe('step_up_unavailable')
        expect(revealErrorKind({ status: 403, message: 'Forbidden' })).toBe(
            'forbidden'
        )
        expect(
            revealErrorKind({
                code: 'CONFLICT',
                status: 409,
                message: 'already revealed',
            })
        ).toBe('conflict')
        expect(revealErrorKind({ message: 'nope' })).toBe('other')
        expect(revealErrorKind(null)).toBe('other')
    })

    it('detects stale row-version conflicts for policy edits', () => {
        expect(isConflictError({ code: 'CONFLICT' })).toBe(true)
        expect(isConflictError({ status: 409 })).toBe(true)
        expect(isConflictError({ data: { code: 'CONFLICT' } })).toBe(true)
        expect(isConflictError({ code: 'FORBIDDEN' })).toBe(false)
    })
})
