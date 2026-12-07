'use client'

import { useMemo } from 'react'

import { visibleEnvironments } from './environments'
import { pathOfGroup } from './path'
import { resolveSetting } from './settings'
import { useTree } from './store'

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
                    archived: false,
                }))
                .sort((a, b) => a.name.localeCompare(b.name)),
        [state]
    )
    return { items, ready }
}

/** The environments declared above the group that backs a project. */
export function useProjectEnvironments(projectId: string): {
    items: {
        id: string
        name: string
        slug: string
        kind: string
        active: boolean
        requireApproval: boolean
    }[]
    pending: boolean
} {
    const { state, ready } = useTree()
    const group = state.groups.find((entry) => entry.projectId === projectId)
    const items =
        group === undefined
            ? []
            : visibleEnvironments(state, group.id).map((environment) => ({
                  id: environment.declarationIds[0] ?? environment.name,
                  name: environment.name,
                  slug: environment.name,
                  kind: environment.kind,
                  active: true,
                  requireApproval: false,
              }))
    return { items, pending: !ready }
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
