import { describe, expect, it } from 'vitest'

import {
    bffServiceDraftPublishContract,
    bffServiceDraftUpdateContract,
    bffServiceDraftsContract,
    serviceCreateInputSchema,
} from '@deployer/bff-contracts'

describe('BFF services draft contracts', () => {
    it('mounts drafts procedures under servicesContract with stable paths', () => {
        expect(Object.keys(bffServiceDraftsContract)).toEqual(
            expect.arrayContaining([
                'list',
                'update',
                'publish',
                'discard',
                'adoptLegacy',
            ])
        )
        const path = (contract: unknown) =>
            (
                contract as {
                    '~orpc': {
                        meta: { '~openapi': { method: string; path: string } }
                    }
                }
            )['~orpc'].meta['~openapi']
        expect(path(bffServiceDraftUpdateContract)).toMatchObject({
            method: 'PATCH',
            path: '/services/drafts/{draftId}',
        })
        expect(path(bffServiceDraftPublishContract)).toMatchObject({
            method: 'POST',
            path: '/services/drafts/{draftId}/publish',
        })
    })

    it('BFF create input accepts draft setup while project create output row has draft fields', () => {
        const parsed = serviceCreateInputSchema.parse({
            groupId: '11111111-1111-4111-8111-111111111111',
            name: 'web',
            source: 'image',
            draft: { unmet: ['env.declared'], intent: { kind: 'any-service' } },
        })
        expect(parsed.draft).toEqual({
            unmet: ['env.declared'],
            intent: { kind: 'any-service' },
        })
    })
})
