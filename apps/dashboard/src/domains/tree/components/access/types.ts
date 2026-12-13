import { GroupsPath } from '@/routes'

import { groupById, pathOfGroup } from '../../core/path'

import type { GroupGrantView, GroupRole } from '../../hooks/access-store'
import type { TreeState } from '../../core/types'

/** `service:deploy` -> `service`. */
export function permissionResource(permission: string): string {
    const at = permission.indexOf(':')
    return at <= 0 ? permission : permission.slice(0, at)
}

/**
 * One row of the access table, whether it is set on this group or inherited. The API keeps the
 * two apart: `groupAccess.list` owns direct grants, `groupAccess.effective` names where every
 * reaching grant is held. The table draws both with the same row shape so the two sections read
 * the same, and only a direct row offers change or remove.
 */
export interface GrantRow {
    /** The grant's id: what `update` and `remove` address. */
    id: string
    subjectType: 'user' | 'role'
    subjectId: string
    role: GroupRole
    inherited: boolean
    sourceGroupId: string
    /** The path the service reported, e.g. `Acme / Platform`. Empty for a direct grant. */
    sourcePath: string
}

/** The part of `groupAccess.effective`'s entry that this panel reads. */
export interface GrantEntry {
    grantId: string
    sourceGroupId: string
    sourcePath: string
    subjectType: 'user' | 'role'
    subjectId: string
    role: GroupRole
    inherited: boolean
}

export const GROUP_ROLES = [
    'viewer',
    'developer',
    'maintainer',
    'owner',
] as const satisfies readonly GroupRole[]

/** The four fixed group roles, in rank order. */
export const GROUP_ROLE_LABEL: Readonly<Record<GroupRole, string>> = {
    viewer: 'Viewer',
    developer: 'Developer',
    maintainer: 'Maintainer',
    owner: 'Owner',
}

export const GROUP_ROLE_OPTIONS: readonly {
    value: GroupRole
    label: string
}[] = GROUP_ROLES.map((role) => ({
    value: role,
    label: GROUP_ROLE_LABEL[role],
}))

export function groupRoleLabel(role: GroupRole | null): string {
    return role === null ? 'No access' : GROUP_ROLE_LABEL[role]
}

/** A direct grant as a table row. */
export function directGrantRow(grant: GroupGrantView): GrantRow {
    return {
        id: grant.id,
        subjectType: grant.subjectType,
        subjectId: grant.subjectId,
        role: grant.role,
        inherited: false,
        sourceGroupId: grant.groupId,
        sourcePath: '',
    }
}

export function directGrantRows(grants: readonly GroupGrantView[]): GrantRow[] {
    return grants.map(directGrantRow)
}

/** Only the entries held above this group: the direct ones already have their own table. */
export function inheritedGrantRows(entries: readonly GrantEntry[]): GrantRow[] {
    return entries
        .filter((entry) => entry.inherited)
        .map((entry) => ({
            id: entry.grantId,
            subjectType: entry.subjectType,
            subjectId: entry.subjectId,
            role: entry.role,
            inherited: true,
            sourceGroupId: entry.sourceGroupId,
            sourcePath: entry.sourcePath,
        }))
}

/** A person's name, a role's label, or the raw id when that read did not answer. */
export function subjectLabel(
    row: Pick<GrantRow, 'subjectType' | 'subjectId'>,
    people: ReadonlyMap<string, { label: string }>,
    roles: ReadonlyMap<string, { label: string }>
): string {
    if (row.subjectType === 'user') {
        return people.get(row.subjectId)?.label ?? row.subjectId
    }
    return roles.get(row.subjectId)?.label ?? row.subjectId
}

export interface GrantSource {
    /** The source group's name from the tree, or the last segment of the reported path. */
    name: string
    /** The reported path, which can name groups the browser's tree has not loaded. */
    path: string
    href: string | null
}

/** Where an inherited row is held, and the access tab that can change it. */
export function grantSource(
    state: TreeState,
    row: Pick<GrantRow, 'sourceGroupId' | 'sourcePath'>
): GrantSource {
    const group = groupById(state, row.sourceGroupId)
    const path = row.sourcePath
    const lastSegment = path
        .split('/')
        .map((part) => part.trim())
        .filter((part) => part !== '')
        .at(-1)
    return {
        name:
            group?.name ??
            (lastSegment === undefined || lastSegment === ''
                ? 'a group above'
                : lastSegment),
        path,
        href:
            group === undefined
                ? null
                : GroupsPath(
                      {
                          path: pathOfGroup(state, group.id)
                              .split('/')
                              .filter((part) => part !== ''),
                      },
                      { tab: 'access' }
                  ),
    }
}
