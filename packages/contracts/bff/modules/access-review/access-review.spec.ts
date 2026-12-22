import { describe, expect, it } from 'vitest'

import {
    ACCESS_REVIEW_REVIEWER_TTL_HOURS_DEFAULT,
    accessReviewExtensionAssignmentCreateSchema,
    accessReviewExtensionAssignmentSchema,
    accessReviewExtensionAssignmentCreatedSchema,
    accessReviewExtensionContract,
    accessReviewExtensionReminderSettingsSchema,
    accessReviewExtensionReminderSettingsUpdateSchema,
    accessReviewExtensionReviewerDecisionBodySchema,
    accessReviewExtensionReviewerItemSchema,
    accessReviewExtensionReviewerSessionSchema,
} from './access-review'

type ValidateFn = (
    input: unknown
) =>
    | Promise<{ issues?: unknown; value?: unknown }>
    | { issues?: unknown; value?: unknown }

interface StandardSchemaLike {
    '~standard': { validate: ValidateFn }
}

interface BuiltContract {
    '~orpc': { inputSchemas?: readonly unknown[] }
}

function inputSchema(contract: BuiltContract): StandardSchemaLike {
    const schema = contract['~orpc'].inputSchemas?.[0] as
        StandardSchemaLike | undefined
    if (schema === undefined) {
        throw new Error('the contract declares no input schema')
    }
    return schema
}

describe('access review extension contract', () => {
    it('mounts reminder settings, assignments and reviewer-access routers', () => {
        expect(Object.keys(accessReviewExtensionContract)).toEqual([
            'reminderSettings',
            'assignments',
            'reviewerAccess',
        ])
        expect(
            Object.keys(accessReviewExtensionContract.reminderSettings)
        ).toEqual(['get', 'update'])
        expect(Object.keys(accessReviewExtensionContract.assignments)).toEqual([
            'list',
            'create',
            'revoke',
        ])
        expect(
            Object.keys(accessReviewExtensionContract.reviewerAccess)
        ).toEqual(['session', 'decide'])
    })

    it('bounds reminder cadence and max reminders per campaign', () => {
        expect(
            accessReviewExtensionReminderSettingsUpdateSchema.parse({
                enabled: true,
                cadenceHours: 1,
                maxRemindersPerCampaign: 20,
            })
        ).toEqual({
            enabled: true,
            cadenceHours: 1,
            maxRemindersPerCampaign: 20,
        })
        expect(
            accessReviewExtensionReminderSettingsUpdateSchema.safeParse({
                enabled: true,
                cadenceHours: 0,
                maxRemindersPerCampaign: 5,
            }).success
        ).toBe(false)
        expect(
            accessReviewExtensionReminderSettingsUpdateSchema.safeParse({
                enabled: true,
                cadenceHours: 169,
                maxRemindersPerCampaign: 5,
            }).success
        ).toBe(false)
        expect(
            accessReviewExtensionReminderSettingsUpdateSchema.safeParse({
                enabled: true,
                cadenceHours: 24,
                maxRemindersPerCampaign: 21,
            }).success
        ).toBe(false)
        expect(
            accessReviewExtensionReminderSettingsSchema.parse({
                organizationId: 'org-1',
                enabled: false,
                cadenceHours: 24,
                maxRemindersPerCampaign: 5,
                configured: false,
                updatedBy: null,
                updatedAt: null,
            })
        ).toMatchObject({ configured: false })
    })

    it('bounds reviewer assignment TTL 24..168 hours with a 48 hour default', () => {
        expect(
            accessReviewExtensionAssignmentCreateSchema.parse({
                reviewerUserId: 'u-1',
            })
        ).toEqual({
            reviewerUserId: 'u-1',
            expiresInHours: ACCESS_REVIEW_REVIEWER_TTL_HOURS_DEFAULT,
        })
        expect(
            accessReviewExtensionAssignmentCreateSchema.safeParse({
                reviewerUserId: 'u-1',
                expiresInHours: 23,
            }).success
        ).toBe(false)
        expect(
            accessReviewExtensionAssignmentCreateSchema.safeParse({
                reviewerUserId: 'u-1',
                expiresInHours: 169,
            }).success
        ).toBe(false)
        expect(
            accessReviewExtensionAssignmentCreateSchema.safeParse({
                reviewerUserId: 'u-1',
                expiresInHours: 168,
            }).success
        ).toBe(true)
    })

    it('returns the token only from create and never on a listed assignment', () => {
        const assignment = {
            id: 'a-1',
            campaignId: 'c-1',
            reviewerUserId: 'u-1',
            expiresAt: '2026-12-18T00:00:00.000Z',
            revokedAt: null,
            revokedBy: null,
            createdBy: 'u-admin',
            createdAt: '2026-12-16T00:00:00.000Z',
            status: 'active' as const,
        }
        expect(accessReviewExtensionAssignmentSchema.parse(assignment)).toEqual(
            assignment
        )
        expect(
            Object.keys(accessReviewExtensionAssignmentSchema.shape)
        ).not.toContain('token')
        expect(
            Object.keys(accessReviewExtensionAssignmentSchema.shape)
        ).not.toContain('tokenHash')
        expect(
            accessReviewExtensionAssignmentCreatedSchema.parse({
                assignment,
                token: 'arv_abcdefghijklmnopqrstuvwxyz012345',
            }).token
        ).toMatch(/^arv_/)
    })

    it('requires a token and a valid decision on the public reviewer decision', async () => {
        const schema = inputSchema(
            accessReviewExtensionContract.reviewerAccess.decide
        )
        const missingToken = await schema['~standard'].validate({
            params: {
                id: '11111111-1111-4111-8111-111111111111',
                itemId: '22222222-2222-4222-8222-222222222222',
            },
            body: { decision: 'keep' },
        })
        expect(missingToken).toHaveProperty('issues')
        const valid = await schema['~standard'].validate({
            params: {
                id: '11111111-1111-4111-8111-111111111111',
                itemId: '22222222-2222-4222-8222-222222222222',
            },
            body: {
                token: 'arv_abcdefghijklmnopqrstuvwxyz012345',
                decision: 'flag',
                note: 'Check owner',
            },
        })
        expect(valid).not.toHaveProperty('issues')
        expect(
            accessReviewExtensionReviewerDecisionBodySchema.safeParse({
                token: 'short',
                decision: 'keep',
            }).success
        ).toBe(false)
    })

    it('keeps tenant ids and grant refs out of the reviewer session item shape', () => {
        const itemKeys = Object.keys(
            accessReviewExtensionReviewerItemSchema.shape
        )
        expect(itemKeys).not.toContain('grantRef')
        expect(itemKeys).not.toContain('subjectUserId')
        expect(itemKeys).not.toContain('organizationId')
        const sessionShape = accessReviewExtensionReviewerSessionSchema.shape
        expect(Object.keys(sessionShape)).not.toContain('organizationId')
        expect(Object.keys(sessionShape.campaign.shape)).not.toContain(
            'organizationId'
        )
        expect(Object.keys(sessionShape.campaign.shape)).not.toContain(
            'reviewerUserIds'
        )
    })
})
