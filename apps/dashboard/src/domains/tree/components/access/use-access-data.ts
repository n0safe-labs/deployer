'use client'

import { useMemo } from 'react'

import { usePeople, useRoleCatalogue } from '@/domains/access/hooks'

import { permissionResource } from './types'

/**
 * What the Access panel reads from the platform: people, the role catalogue for role subjects,
 * and what each permission means. Group grants themselves come from `access-store.ts`.
 *
 * Teams do not exist in the API, so the panel offers people and platform roles only.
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

/** Permissions grouped by resource, both lists sorted. */
export function permissionsByResource(
    permissions: readonly string[]
): { resource: string; permissions: string[] }[] {
    const map = new Map<string, string[]>()
    for (const permission of [...permissions].sort()) {
        const resource = permissionResource(permission)
        map.set(resource, [...(map.get(resource) ?? []), permission])
    }
    return [...map.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([resource, list]) => ({ resource, permissions: list }))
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

export interface PersonOption {
    id: string
    label: string
    detail: string
    suspended: boolean
}

export interface RoleOption {
    id: string
    name: string
    label: string
    rank: number
}

export function useAccessData() {
    const rolesQuery = useRoleCatalogue()
    const peopleQuery = usePeople(PEOPLE_PAGE)

    const roles = useMemo<RoleOption[]>(
        () =>
            (rolesQuery.data?.roles ?? []).map((role) => ({
                id: role.id,
                name: role.name,
                label: role.label,
                rank: role.rank,
            })),
        [rolesQuery.data]
    )
    const info = useMemo(
        () => permissionInfo(rolesQuery.data?.catalog ?? []),
        [rolesQuery.data]
    )
    const people = useMemo<PersonOption[]>(
        () =>
            (peopleQuery.data?.items ?? []).map((user) => ({
                id: user.id,
                label: user.name,
                detail: user.email,
                suspended: user.suspended,
            })),
        [peopleQuery.data]
    )
    const peopleById = useMemo(
        () => new Map(people.map((person) => [person.id, person])),
        [people]
    )
    const rolesByName = useMemo(
        () => new Map(roles.map((role) => [role.name, role])),
        [roles]
    )

    return {
        roles,
        rolesQuery,
        rolesByName,
        info,
        people,
        peopleQuery,
        peopleById,
        /** More people exist than were loaded. */
        peoplePartial: (peopleQuery.data?.total ?? 0) > people.length,
    }
}
