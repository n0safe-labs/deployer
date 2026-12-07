'use client'

import { useMemo } from 'react'

import { usePeople, useRoleCatalogue } from '@/domains/access/hooks'

import { permissionResource } from '../../access'

import type { AccessRole, GrantSubject } from '../../access'

/**
 * What the Access panel reads from the platform: the roles and what each permission means (real),
 * and the people (real). Teams: there is no teams API yet, so none can be offered; the panel hides
 * the "Team" choice until `teams.available` is true (the one place to change when a teams hook lands).
 */

const PEOPLE_PAGE = {
    q: '',
    role: '',
    status: 'all',
    sort: 'name',
    direction: 'asc',
    limit: 100,
    offset: 0,
} as const

interface CatalogGroupLike {
    label: string
    permissions: readonly { key: string; label: string; description: string }[]
}

export interface PermissionInfo {
    label: (permission: string) => string
    description: (permission: string) => string | null
    /** The heading for a resource, from the catalogue group when there is one. */
    resourceLabel: (resource: string) => string
}

function sentenceCase(text: string): string {
    const spaced = text.replace(/[-_]/g, ' ')
    return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

export function permissionInfo(
    catalog: readonly CatalogGroupLike[]
): PermissionInfo {
    const entries = new Map<
        string,
        { label: string; description: string; group: string }
    >()
    const groupOfResource = new Map<string, string>()
    for (const group of catalog) {
        for (const entry of group.permissions) {
            entries.set(entry.key, {
                label: entry.label,
                description: entry.description,
                group: group.label,
            })
            if (!groupOfResource.has(permissionResource(entry.key)))
                groupOfResource.set(permissionResource(entry.key), group.label)
        }
    }
    return {
        label: (permission) => entries.get(permission)?.label ?? permission,
        description: (permission) => {
            const text = entries.get(permission)?.description
            return text === undefined || text === '' ? null : text
        },
        resourceLabel: (resource) =>
            groupOfResource.get(resource) ?? sentenceCase(resource),
    }
}

export interface PersonOption extends GrantSubject {
    kind: 'user'
    detail: string
    suspended: boolean
}

export function useAccessData() {
    const rolesQuery = useRoleCatalogue()
    const peopleQuery = usePeople(PEOPLE_PAGE)

    const roles = useMemo<AccessRole[]>(
        () =>
            (rolesQuery.data?.roles ?? []).map((role) => {
                // The role list may carry a scope (project, service, ...); when it does not, the role is offered.
                const scope = (role as unknown as Record<string, unknown>).scope
                return {
                    id: role.id,
                    name: role.name,
                    label: role.label,
                    rank: role.rank,
                    permissions: role.permissions,
                    ...(typeof scope === 'string' ? { scope } : {}),
                }
            }),
        [rolesQuery.data]
    )
    const info = useMemo(
        () => permissionInfo(rolesQuery.data?.catalog ?? []),
        [rolesQuery.data]
    )

    const people = useMemo<PersonOption[]>(
        () =>
            (peopleQuery.data?.items ?? []).map((user) => ({
                kind: 'user' as const,
                id: user.id,
                label: user.name,
                detail: user.email,
                suspended: user.suspended,
            })),
        [peopleQuery.data]
    )

    return {
        roles,
        rolesQuery,
        info,
        people,
        peopleQuery,
        /** More people exist than were loaded. */
        peoplePartial: (peopleQuery.data?.total ?? 0) > people.length,
        teams: { available: false as boolean, items: [] as GrantSubject[] },
    }
}
