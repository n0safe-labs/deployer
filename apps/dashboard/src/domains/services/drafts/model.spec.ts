import { describe, expect, it } from 'vitest'

import { bulkTargets, type ServiceEntry } from '@/domains/services-index/model'

import {
    canDiscardDraft,
    canPublishDraft,
    draftConflictMessage,
    draftRevision,
    draftUnmet,
    parseDraftConflict,
    parseDraftNotReady,
    planLegacyMigration,
} from './model'

const legacy = {
    unmet: ['env.declared'],
    intent: { kind: 'any-service' as const },
    at: '2026-12-01T00:00:00.000Z',
}

describe('dashboard drafts model', () => {
    it('enables publish only for a server draft with no unmet blockers', () => {
        expect(canPublishDraft({ state: 'draft', setup: { unmet: [] } })).toBe(
            true
        )
        expect(
            canPublishDraft({
                state: 'draft',
                setup: { unmet: ['env.declared'] },
            })
        ).toBe(false)
        expect(canPublishDraft({ state: 'active', setup: null })).toBe(false)
        expect(canPublishDraft(null)).toBe(false)
        expect(canDiscardDraft({ state: 'draft', revision: 2 })).toBe(true)
        expect(canDiscardDraft({ state: 'active', revision: 2 })).toBe(false)
        expect(draftUnmet({ setup: { unmet: ['a'] } })).toEqual(['a'])
        expect(draftRevision({ revision: 5 })).toBe(5)
        expect(draftRevision({})).toBe(1)
    })

    it('parses the typed two-tab DRAFT_CONFLICT payload and its message', () => {
        const conflict = parseDraftConflict({
            code: 'DRAFT_CONFLICT',
            message: 'DRAFT_CONFLICT: stale',
            data: {
                code: 'draft_conflict',
                draftId: 'svc-1',
                currentRevision: 4,
                reason: 'revision is stale',
            },
        })
        expect(conflict).toEqual({
            draftId: 'svc-1',
            currentRevision: 4,
            reason: 'revision is stale',
        })
        expect(draftConflictMessage(conflict!)).toContain(
            'Reload the latest revision'
        )
        expect(
            parseDraftConflict({ code: 'CONFLICT', data: { code: 'CONFLICT' } })
        ).toBeNull()
    })

    it('parses DRAFT_NOT_READY blockers', () => {
        expect(
            parseDraftNotReady({
                code: 'DRAFT_NOT_READY',
                data: {
                    code: 'draft_not_ready',
                    draftId: 'svc-1',
                    unmet: ['env.declared', 5],
                    reason: 'blocked',
                },
            })
        ).toEqual({
            draftId: 'svc-1',
            unmet: ['env.declared'],
            reason: 'blocked',
        })
    })

    it('plans legacy migration as adopt for active rows and browser-only without a row', () => {
        expect(
            planLegacyMigration(legacy, {
                id: 'svc-1',
                state: 'active',
                revision: 3,
            })
        ).toEqual({
            kind: 'adopt',
            serviceId: 'svc-1',
            expectedRevision: 3,
            setup: {
                unmet: ['env.declared'],
                intent: { kind: 'any-service' },
            },
        })
        expect(planLegacyMigration(legacy, null)).toEqual({
            kind: 'browser-only',
            serviceId: '',
            setup: {
                unmet: ['env.declared'],
                intent: { kind: 'any-service' },
            },
        })
        expect(
            planLegacyMigration(legacy, {
                id: 'svc-1',
                state: 'draft',
                revision: 2,
            })
        ).toEqual({ kind: 'already-draft', serviceId: 'svc-1' })
        expect(planLegacyMigration(null, null)).toEqual({ kind: 'none' })
    })

    it('bulk actions skip draft services in every lifecycle action', () => {
        const entry = (
            id: string,
            state: 'active' | 'draft',
            active = true
        ): ServiceEntry => ({
            key: `p/${id}`,
            id,
            name: id,
            description: null,
            projectId: 'p',
            projectName: 'P',
            type: 'application',
            providerId: 'manual',
            active,
            state,
            port: null,
            updatedAt: '2026-12-01T00:00:00.000Z',
            latestRelease: null,
        })
        for (const action of ['pause', 'resume', 'redeploy'] as const) {
            const result = bulkTargets(action, [
                entry('draft', 'draft'),
                entry('active', 'active', action !== 'resume'),
            ])
            expect(result.targets.map((row) => row.id)).toEqual(['active'])
            expect(result.skipped.map((row) => row.id)).toEqual(['draft'])
        }
    })
})
