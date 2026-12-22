import { describe, expect, it } from 'vitest'

import {
    featureFlagChangePendingApprovalCode,
    featureFlagDelegationCreateSchema,
    featureFlagScheduleApproveSchema,
    featureFlagScheduleConflictCode,
    featureFlagScheduleConflictPayloadSchema,
    featureFlagScheduleCreateSchema,
    featureFlagSchedulePatchSchema,
    featureFlagScheduleRejectSchema,
    flagsContract,
} from './flags'

const FLAG_ID = '11111111-1111-4111-8111-111111111111'
const USER_A = 'user-a'
const USER_B = 'user-b'
const FUTURE = '2026-12-17T00:00:00.000Z'
const LATER = '2026-12-18T00:00:00.000Z'

describe('featureFlagScheduleCreateSchema', () => {
    it('accepts a future iso scheduled time with a typed patch', () => {
        const parsed = featureFlagScheduleCreateSchema.safeParse({
            rowVersion: 2,
            scheduledFor: FUTURE,
            patch: { enabled: false, value: false, kind: 'boolean' },
            note: 'Kill switch during the window',
        })
        expect(parsed.success).toBe(true)
    })

    it('rejects a non-positive rowVersion and a non-iso time', () => {
        expect(
            featureFlagScheduleCreateSchema.safeParse({
                rowVersion: 0,
                scheduledFor: FUTURE,
                patch: { enabled: false },
            }).success
        ).toBe(false)
        expect(
            featureFlagScheduleCreateSchema.safeParse({
                rowVersion: 1,
                scheduledFor: 'tomorrow',
                patch: { enabled: false },
            }).success
        ).toBe(false)
    })

    it('rejects a key or scope inside a delayed patch', () => {
        expect(
            featureFlagSchedulePatchSchema.safeParse({ key: 'renamed.key' })
                .success
        ).toBe(false)
        expect(
            featureFlagSchedulePatchSchema.safeParse({ scopeKind: 'project' })
                .success
        ).toBe(false)
    })

    it('rejects a kind/value mismatch in the patch', () => {
        expect(
            featureFlagScheduleCreateSchema.safeParse({
                rowVersion: 1,
                scheduledFor: FUTURE,
                patch: { kind: 'number', value: 'not a number' },
            }).success
        ).toBe(false)
    })
})

describe('schedule decision inputs', () => {
    it('allows optional approve note, requires a non-empty reject reason', () => {
        expect(featureFlagScheduleApproveSchema.safeParse({}).success).toBe(
            true
        )
        expect(
            featureFlagScheduleRejectSchema.safeParse({ reason: '   ' }).success
        ).toBe(false)
        expect(
            featureFlagScheduleRejectSchema.safeParse({ reason: 'no' }).success
        ).toBe(true)
    })
})

describe('featureFlagDelegationCreateSchema', () => {
    it('accepts an organization delegation without a flag', () => {
        expect(
            featureFlagDelegationCreateSchema.safeParse({
                delegatorId: USER_A,
                delegateId: USER_B,
                expiresAt: LATER,
            }).success
        ).toBe(true)
    })

    it('accepts a flag delegation with the flag and rejects one without', () => {
        expect(
            featureFlagDelegationCreateSchema.safeParse({
                delegatorId: USER_A,
                delegateId: USER_B,
                scopeKind: 'flag',
                flagId: FLAG_ID,
                expiresAt: LATER,
            }).success
        ).toBe(true)
        expect(
            featureFlagDelegationCreateSchema.safeParse({
                delegatorId: USER_A,
                delegateId: USER_B,
                scopeKind: 'flag',
                expiresAt: LATER,
            }).success
        ).toBe(false)
    })

    it('rejects expiresAt not after startsAt and an organization flagId', () => {
        expect(
            featureFlagDelegationCreateSchema.safeParse({
                delegatorId: USER_A,
                delegateId: USER_B,
                startsAt: LATER,
                expiresAt: FUTURE,
            }).success
        ).toBe(false)
        expect(
            featureFlagDelegationCreateSchema.safeParse({
                delegatorId: USER_A,
                delegateId: USER_B,
                scopeKind: 'organization',
                flagId: FLAG_ID,
                expiresAt: LATER,
            }).success
        ).toBe(false)
    })
})

describe('custom schedule conflict contracts', () => {
    it('uses the declared machine codes and reason literals', () => {
        expect(featureFlagChangePendingApprovalCode).toBe(
            'flag_change_pending_approval'
        )
        expect(featureFlagScheduleConflictCode).toBe('flag_schedule_conflict')
        expect(
            featureFlagScheduleConflictPayloadSchema.safeParse({
                statusCode: 409,
                code: 'flag_schedule_conflict',
                message: 'conflict',
                orpcCode: 'flag_schedule_conflict',
                reason: 'flag_schedule_conflict',
            }).success
        ).toBe(true)
        expect(
            featureFlagScheduleConflictPayloadSchema.safeParse({
                statusCode: 409,
                code: 'FLAG_SCHEDULE_CONFLICT',
                message: 'conflict',
                orpcCode: 'FLAG_SCHEDULE_CONFLICT',
                reason: 'something_else',
            }).success
        ).toBe(false)
    })

    it('mounts the new procedures on the flags router', () => {
        for (const key of [
            'schedule',
            'schedules',
            'approve',
            'reject',
            'cancel',
            'listDue',
            'listDelegations',
            'createDelegation',
            'revokeDelegation',
        ]) {
            expect(flagsContract).toHaveProperty(key)
        }
    })
})
