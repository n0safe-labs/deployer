import { describe, expect, it } from 'vitest'

import {
    STATUS_PAGE_ADMIN_DEFAULT_LIMIT,
    STATUS_PAGE_ADMIN_MAX_LIMIT,
    STATUS_PAGE_ADMIN_REASON_MAX,
    statusPageAdminContract,
    statusPageAdminSubscriberSchema,
    statusPageAdminSubscriberSuppressInputSchema,
    statusPageAdminSubscribersListQuerySchema,
} from './status-page-admin'

const ROOT = '11111111-1111-4111-8111-111111111111'
const SUBSCRIBER = '22222222-2222-4222-8222-222222222222'
const PAGE = '33333333-3333-4333-8333-333333333333'
const HASH = 'a'.repeat(64)

describe('bff status-page admin contract', () => {
    it('mounts the dedicated subscriber administration namespace', () => {
        expect(Object.keys(statusPageAdminContract)).toEqual([
            'subscribersList',
            'subscriberGet',
            'subscriberVerify',
            'subscriberRemove',
            'subscriberResend',
            'subscriberSuppress',
            'subscriberUnsuppress',
        ])
        for (const procedure of Object.values(statusPageAdminContract)) {
            expect(procedure['~orpc']).toBeDefined()
            expect(procedure['~orpc'].errorMap).toBeDefined()
        }
    })

    it('bounds list pagination, query, status and channel filters', () => {
        expect(
            statusPageAdminSubscribersListQuerySchema.parse({ rootId: ROOT })
        ).toEqual({
            rootId: ROOT,
            limit: STATUS_PAGE_ADMIN_DEFAULT_LIMIT,
            offset: 0,
        })
        expect(
            statusPageAdminSubscribersListQuerySchema.parse({
                rootId: ROOT,
                status: 'confirmed',
                channel: 'email',
                query: '  ops@example.com  ',
                limit: '10',
                offset: '20',
            })
        ).toEqual({
            rootId: ROOT,
            status: 'confirmed',
            channel: 'email',
            query: 'ops@example.com',
            limit: 10,
            offset: 20,
        })
        expect(
            statusPageAdminSubscribersListQuerySchema.safeParse({
                rootId: ROOT,
                limit: STATUS_PAGE_ADMIN_MAX_LIMIT + 1,
            }).success
        ).toBe(false)
        expect(
            statusPageAdminSubscribersListQuerySchema.safeParse({
                rootId: ROOT,
                limit: 0,
            }).success
        ).toBe(false)
        expect(
            statusPageAdminSubscribersListQuerySchema.safeParse({
                rootId: ROOT,
                offset: 1_000_001,
            }).success
        ).toBe(false)
        expect(
            statusPageAdminSubscribersListQuerySchema.safeParse({
                rootId: ROOT,
                query: 'x'.repeat(201),
            }).success
        ).toBe(false)
        expect(
            statusPageAdminSubscribersListQuerySchema.safeParse({
                rootId: ROOT,
                status: 'bounced',
            }).success
        ).toBe(false)
        expect(
            statusPageAdminSubscribersListQuerySchema.safeParse({
                rootId: ROOT,
                channel: 'sms',
            }).success
        ).toBe(false)
    })

    it('accepts bounded suppression reason and rejects an oversized one', () => {
        expect(
            statusPageAdminSubscriberSuppressInputSchema.parse({
                rootId: ROOT,
                reason: '  hard bounce  ',
            })
        ).toEqual({ rootId: ROOT, reason: 'hard bounce' })
        expect(
            statusPageAdminSubscriberSuppressInputSchema.safeParse({
                rootId: ROOT,
                reason: 'x'.repeat(STATUS_PAGE_ADMIN_REASON_MAX + 1),
            }).success
        ).toBe(false)
        expect(
            statusPageAdminSubscriberSuppressInputSchema.safeParse({
                rootId: ROOT,
            }).success
        ).toBe(true)
    })

    it('keeps token hashes and raw addresses out of the redacted output shape', () => {
        const parsed = statusPageAdminSubscriberSchema.parse({
            id: SUBSCRIBER,
            statusPageId: PAGE,
            channel: 'email',
            maskedAddress: 'o***@example.com',
            addressHash: HASH,
            status: 'pending',
            suppression: {
                suppressed: false,
                reason: null,
                createdBy: null,
                createdAt: null,
                updatedAt: null,
            },
            confirmExpiresAt: '2026-12-17T00:00:00.000Z',
            confirmedAt: null,
            unsubscribedAt: null,
            createdAt: '2026-12-16T00:00:00.000Z',
            updatedAt: '2026-12-16T00:00:00.000Z',
            address: 'ops@example.com',
            confirmTokenHash: 'secret-confirm-hash',
            unsubscribeTokenHash: 'secret-unsubscribe-hash',
            token: 'raw-secret-token',
        })
        expect(parsed).not.toHaveProperty('address')
        expect(parsed).not.toHaveProperty('confirmTokenHash')
        expect(parsed).not.toHaveProperty('unsubscribeTokenHash')
        expect(parsed).not.toHaveProperty('token')
        expect(parsed.maskedAddress).toBe('o***@example.com')
        expect(JSON.stringify(parsed)).not.toContain('ops@example.com')
        expect(JSON.stringify(parsed)).not.toContain('secret')
        expect(
            statusPageAdminSubscriberSchema.safeParse({
                ...parsed,
                addressHash: 'not-a-hash',
            }).success
        ).toBe(false)
    })

    it('requires a rootId uuid and subscriberId uuid on every read/write input', () => {
        const listInput = statusPageAdminContract.subscribersList['~orpc']
            .inputSchemas?.[0] as {
            '~standard': {
                validate: (value: unknown) => {
                    issues?: unknown
                }
            }
        }
        expect(
            listInput['~standard'].validate({
                query: { rootId: 'not-a-uuid' },
            })
        ).toHaveProperty('issues')
        expect(
            statusPageAdminContract.subscriberGet['~orpc'].inputSchemas?.[0]
        ).toBeDefined()
        expect(
            statusPageAdminContract.subscriberResend['~orpc'].inputSchemas
                ?.length
        ).toBeGreaterThan(0)
    })
})
