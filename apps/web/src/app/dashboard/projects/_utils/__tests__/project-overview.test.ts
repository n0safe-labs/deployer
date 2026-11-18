import { describe, expect, it } from 'vitest'

import {
    canDeleteProject,
    matchesProjectQuery,
    projectDeleteScope,
    sortProjects,
} from '../project-overview'

import type { ProjectRow } from '../project-overview'

const p = (
    id: string,
    name: string,
    over: Partial<ProjectRow> = {}
): ProjectRow => ({
    id,
    name,
    description: null,
    baseDomain: null,
    network: null,
    ownerId: 'owner-1',
    settings: null,
    createdAt: '2026-09-01T00:00:00Z',
    updatedAt: '2026-10-01T00:00:00Z',
    _count: { services: 0, environments: 0, members: 1 },
    latestDeployment: null,
    ...over,
})

describe('project overview helpers', () => {
    const beta = p('p1', 'beta')
    const projects = [
        beta,
        p('p2', 'alpha', {
            updatedAt: '2026-10-05T00:00:00Z',
            latestDeployment: {
                id: 'd2',
                status: 'success',
                createdAt: '2026-10-03T00:00:00Z',
            },
        }),
    ]

    it('sorts on the row, including its server latest deployment', () => {
        expect(sortProjects(projects, 'name')[0]?.name).toBe('alpha')
        expect(sortProjects(projects, 'updated')[0]?.id).toBe('p2')
        expect(sortProjects(projects, 'lastDeploy')[0]?.id).toBe('p2')
    })

    it('matches name, id and description', () => {
        expect(matchesProjectQuery(beta, 'BET')).toBe(true)
        expect(matchesProjectQuery(beta, 'p1')).toBe(true)
        expect(matchesProjectQuery(beta, 'zzz')).toBe(false)
    })

    it('names a blast radius past any client window', () => {
        // The old join counted a 100-row window: this project would read 0.
        expect(
            projectDeleteScope({ services: 250, environments: 12 })
        ).toBe('250 services and 12 environments')
        expect(projectDeleteScope({ services: 1, environments: 1 })).toBe(
            '1 service and 1 environment'
        )
    })

    it('lets only the owner delete the project', () => {
        expect(canDeleteProject(beta, 'owner-1')).toBe(true)
        expect(canDeleteProject(beta, 'someone-else')).toBe(false)
        // A platform capability is not ownership (`assertCanDelete` in the API).
        expect(canDeleteProject(beta, null)).toBe(false)
    })
})
