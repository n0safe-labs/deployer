import { describe, expect, it } from 'vitest'

import { projectArchiveOutputSchema } from './archive'
import {
    projectInvitationIssuedSchema,
    projectInvitationSchema,
    projectTransferRefusalCodeSchema,
} from './collaborators'
import { projectListContract } from './list'

const PROJECT_ID = '00000000-0000-4000-8000-000000000001'
const INVITATION_ID = '00000000-0000-4000-8000-000000000002'
const TOKEN = '0123456789abcdefghijklmnopqrstuv'

const invitation = {
    id: INVITATION_ID,
    projectId: PROJECT_ID,
    email: 'teammate@example.com',
    role: 'maintainer',
    permissions: null,
    invitedBy: 'owner-1',
    createdAt: '2026-12-16T00:00:00.000Z',
    expiresAt: '2026-12-23T00:00:00.000Z',
    status: 'pending',
    acceptedAt: null,
    revokedAt: null,
} as const

describe('project invitation issued shape', () => {
    it('returns the raw token and its accept path exactly once, at mint time', () => {
        const issued = projectInvitationIssuedSchema.parse({
            invitation,
            token: TOKEN,
            acceptPath: `/projects/invitations/${TOKEN}`,
            delivery: {
                method: 'link',
                mailSent: false,
                note: 'No mail is sent; hand over the link.',
            },
        })
        expect(issued.acceptPath).toBe(`/projects/invitations/${TOKEN}`)
        expect(issued.token).toBe(TOKEN)
    })

    it('requires the token in the issued shape, and the listed shape never carries one', () => {
        const { token: _token, ...withoutToken } = {
            invitation,
            token: TOKEN,
            acceptPath: `/projects/invitations/${TOKEN}`,
            delivery: {
                method: 'link' as const,
                mailSent: false as const,
                note: 'No mail is sent; hand over the link.',
            },
        }
        expect(
            projectInvitationIssuedSchema.safeParse(withoutToken).success
        ).toBe(false)
        expect(projectInvitationSchema.shape).not.toHaveProperty('token')
        expect(projectInvitationSchema.shape).not.toHaveProperty('acceptPath')
    })
})

describe('project transfer refusal codes', () => {
    it('accepts the closed refusal vocabulary and rejects anything else', () => {
        for (const code of [
            'NOT_OWNER',
            'TARGET_NOT_MEMBER',
            'TARGET_ROLE_TOO_LOW',
            'PROJECT_ARCHIVED',
            'TRANSFER_PENDING',
        ]) {
            expect(
                projectTransferRefusalCodeSchema.safeParse(code).success
            ).toBe(true)
        }
        expect(
            projectTransferRefusalCodeSchema.safeParse('BOGUS').success
        ).toBe(false)
    })
})

describe('project archive output', () => {
    const project = {
        id: PROJECT_ID,
        name: 'demo',
        description: null,
        baseDomain: null,
        network: null,
        ownerId: 'owner-1',
        planId: 'free',
        settings: null,
        archivedAt: null,
        createdAt: '2026-12-16T00:00:00.000Z',
        updatedAt: '2026-12-16T00:00:00.000Z',
    }

    it('requires `stops`, even when nothing was stopped', () => {
        expect(
            projectArchiveOutputSchema.safeParse({ project, stops: [] }).success
        ).toBe(true)
        const missing = projectArchiveOutputSchema.safeParse({ project })
        expect(missing.success).toBe(false)
        if (!missing.success) {
            expect(missing.error.issues.map((i) => i.path.join('.'))).toEqual([
                'stops',
            ])
        }
    })
})

type ValidateFn = (input: unknown) => Promise<{
    issues?: unknown
    value?: { query?: { filter?: Record<string, unknown> } }
}>

/** The schema the running list handler validates with — not a local copy. */
function contractInputSchema(): ValidateFn {
    const descriptor = (
        projectListContract as unknown as {
            '~orpc': {
                inputSchemas: readonly {
                    '~standard': { validate: ValidateFn }
                }[]
            }
        }
    )['~orpc']
    const schema = descriptor.inputSchemas[0]
    if (schema === undefined) {
        throw new Error('the contract declares no input schema')
    }
    return (input) => schema['~standard'].validate(input)
}

describe('project list archived filter', () => {
    it('accepts an `archived` boolean equality filter', async () => {
        const validate = contractInputSchema()
        const result = await validate({
            query: { filter: { archived: { operator: 'eq', value: true } } },
        })
        expect(result.issues).toBeUndefined()
        expect(result.value?.query?.filter?.archived).toEqual({
            operator: 'eq',
            value: true,
        })
    })
})
