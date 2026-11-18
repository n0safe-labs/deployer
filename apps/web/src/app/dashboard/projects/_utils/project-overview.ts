import z from 'zod/v4'

import type { projectWithStatsSchema } from '@deployer/contracts-entities'

import { toTime } from './workload'

/**
 * A project as the list returns it: the row already carries its server-computed
 * `_count` and `latestDeployment`, so nothing here folds a 100-row window.
 */
export type ProjectRow = z.infer<typeof projectWithStatsSchema>

export type ProjectSortKey = 'updated' | 'name' | 'created' | 'lastDeploy'

export function sortProjects(
    projects: readonly ProjectRow[],
    key: ProjectSortKey
): ProjectRow[] {
    const copy = [...projects]
    copy.sort((a, b) => {
        if (key === 'name') return a.name.localeCompare(b.name)
        if (key === 'created')
            return (toTime(b.createdAt) ?? 0) - (toTime(a.createdAt) ?? 0)
        if (key === 'lastDeploy') {
            return (
                (toTime(b.latestDeployment?.createdAt) ?? 0) -
                (toTime(a.latestDeployment?.createdAt) ?? 0)
            )
        }
        return (toTime(b.updatedAt) ?? 0) - (toTime(a.updatedAt) ?? 0)
    })
    return copy
}

export function matchesProjectQuery(
    project: Pick<ProjectRow, 'id' | 'name' | 'description'>,
    query: string
): boolean {
    const q = query.trim().toLowerCase()
    if (!q) return true
    return (
        project.name.toLowerCase().includes(q) ||
        project.id.toLowerCase().includes(q) ||
        (project.description ?? '').toLowerCase().includes(q)
    )
}

/**
 * Deleting a project is the OWNER's alone — the API allows no other role and no
 * platform capability (`project.entity.ts` `assertCanDelete`). The row's
 * `ownerId` is the same payload that names its counts, so the dialog can refuse
 * before the operator types the name.
 */
export function canDeleteProject(
    project: Pick<ProjectRow, 'ownerId'>,
    userId: string | null
): boolean {
    return userId !== null && project.ownerId === userId
}

/**
 * "5 services and 2 environments" — the blast radius the delete dialog prints.
 * Both numbers come from the server `_count`; `—` is not an option on the one
 * action that cannot be undone, so a missing count is a contract bug, not a 0.
 */
export function projectDeleteScope(count: {
    services: number
    environments: number
}): string {
    const plural = (value: number, one: string, many: string) =>
        `${String(value)} ${value === 1 ? one : many}`
    return `${plural(count.services, 'service', 'services')} and ${plural(
        count.environments,
        'environment',
        'environments'
    )}`
}
