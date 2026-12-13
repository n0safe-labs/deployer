'use client'

import { useMemo } from 'react'

import { useQuery } from '@/lib/query/tanstack'

import { treeEndpoints } from '../endpoints'
import { pathOfGroup } from '../core/path'
import { resolveSetting } from '../settings-previews/settings'
import { useTree } from '../core/store'

/** A top-level group that is backed by a real project: the shape the remaining screens need. */
export interface ProjectGroup {
    id: string
    name: string
    groupId: string
    path: string
    services: number
    archived: boolean
}

export function useProjectGroups(): { items: ProjectGroup[]; ready: boolean } {
    const { state, ready } = useTree()
    // The tree knows the groups, but not whether their projects are archived: that fact
    // lives on the project row. Until the list answers, `archived` stays false (the
    // read-only state is never invented, it simply has not arrived yet).
    const projects = useQuery({
        ...treeEndpoints.projectsList.queryOptions({
            input: { query: { limit: 100, offset: 0 } },
        }),
        staleTime: 30_000,
    })
    const archivedById = useMemo(
        () =>
            new Map(
                (projects.data?.items ?? []).map((project) => [
                    project.id,
                    project.archived,
                ])
            ),
        [projects.data]
    )
    const items = useMemo(
        () =>
            state.groups
                .filter((group) => group.projectId !== null)
                .map((group) => ({
                    id: group.projectId ?? '',
                    name: group.name,
                    groupId: group.id,
                    path: pathOfGroup(state, group.id),
                    services: state.services.filter(
                        (service) => service.groupId === group.id
                    ).length,
                    archived: archivedById.get(group.projectId ?? '') ?? false,
                }))
                .sort((a, b) => a.name.localeCompare(b.name)),
        [state, archivedById]
    )
    return { items, ready }
}

/** The environments of a real project, as the project detail rows carry them. */
export function useProjectEnvironments(projectId: string): {
    items: {
        id: string
        name: string
        slug: string
        kind: string
        active: boolean
        requireApproval: boolean
        status: string
    }[]
    pending: boolean
} {
    const query = useQuery({
        ...treeEndpoints.projectsGet.queryOptions({
            input: { params: { projectId } },
        }),
        enabled: projectId !== '',
        staleTime: 30_000,
    })
    const items = (query.data?.environments ?? []).map((environment) => ({
        id: environment.id,
        name: environment.name,
        slug: environment.slug,
        kind: environment.kind,
        active: environment.active,
        requireApproval: environment.requireApproval,
        status: environment.status,
    }))
    return { items, pending: projectId !== '' && query.isPending }
}

/** The group behind a project, its services and its base domain. */
export function useProjectContext(projectId: string) {
    const { state, ready } = useTree()
    const group = state.groups.find((entry) => entry.projectId === projectId)
    const domain =
        group === undefined
            ? null
            : resolveSetting(state, group.id, 'domains.domain')?.value
    return {
        pending: !ready,
        project:
            group === undefined ? null : { id: projectId, name: group.name },
        services: state.services
            .filter((service) => service.projectId === projectId)
            .map((service) => ({
                id: service.id,
                name: service.name,
                type: service.type ?? 'application',
                providerId: service.providerId ?? '',
                port: service.port ?? null,
            })),
        baseDomain: typeof domain === 'string' ? domain : null,
    }
}
