import { ORPCError } from '@orpc/client'
import { describe, expect, it } from 'vitest'

import type { ConfigPlan } from '@deployer/project-contracts'

import {
    isConfigRepoProcedureMissing,
    planForProject,
    summarizePlan,
} from './config-repo'

describe('isConfigRepoProcedureMissing', () => {
    it('treats a served domain 404 as a real state, not a gap', () => {
        const served = new ORPCError('NOT_FOUND', {
            data: {
                statusCode: 404,
                code: 'NOT_FOUND',
                message: 'No configuration repository configured',
                orpcCode: 'NOT_FOUND',
            },
        })
        expect(isConfigRepoProcedureMissing(served)).toBe(false)
    })

    it('treats a bare route 404 as a missing procedure', () => {
        expect(isConfigRepoProcedureMissing(new ORPCError('NOT_FOUND'))).toBe(
            true
        )
    })

    it('recognises not-implemented and plain network failures', () => {
        expect(
            isConfigRepoProcedureMissing(new ORPCError('NOT_IMPLEMENTED'))
        ).toBe(true)
        expect(
            isConfigRepoProcedureMissing(
                new Error('configRepo.status is not implemented')
            )
        ).toBe(true)
    })
})

describe('planForProject', () => {
    it('returns only this project’s slice of a repo-wide plan', () => {
        const plan = {
            projects: [
                { projectId: 'a', project: 'alpha' },
                { projectId: 'b', project: 'beta' },
            ],
        } as unknown as ConfigPlan
        expect(planForProject(plan, 'b')?.project).toBe('beta')
        expect(planForProject(plan, 'missing')).toBeNull()
        expect(planForProject(undefined, 'a')).toBeNull()
    })
})

describe('summarizePlan', () => {
    it('keeps zero counts visible', () => {
        const plan = {
            summary: {
                create: 1,
                update: 0,
                unchanged: 3,
                remove: 0,
                manual: 0,
                errors: 0,
            },
        } as unknown as Parameters<typeof summarizePlan>[0]
        expect(summarizePlan(plan)).toBe(
            '1 create · 0 update · 0 remove · 3 no change'
        )
        expect(summarizePlan(null)).toBe('No plan for this project')
    })
})
