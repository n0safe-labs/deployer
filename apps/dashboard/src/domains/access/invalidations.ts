'use client'

import type { QueryKey } from '@tanstack/react-query'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'

import { accessEndpoints, type AccessEndpoints } from './endpoints'

/**
 * Every access read. The old scope was the whole `access` namespace
 * (`orpc.access.key()`): a role change moves the people list, the person,
 * the overview counts and the audit log at once, so every mutation below
 * refreshes the full access query set. `simulate` and `auditExport` write
 * nothing and deliberately have no entry.
 */
type AccessQueryKeyFactories = Pick<
    { [K in keyof AccessEndpoints]: () => QueryKey },
    | 'overview'
    | 'usersList'
    | 'userDetail'
    | 'rolesList'
    | 'roleAssignments'
    | 'roleScopeOptions'
    | 'roleTemplates'
    | 'roleTemplateDiff'
    | 'roleEffective'
    | 'effectiveExplain'
    | 'decisionLog'
    | 'invitationsList'
    | 'apiKeysList'
    | 'auditList'
>

const accessQueryKeys = (keys: AccessQueryKeyFactories): QueryKey[] => [
    keys.overview(),
    keys.usersList(),
    keys.userDetail(),
    keys.rolesList(),
    keys.roleAssignments(),
    keys.roleScopeOptions(),
    keys.roleTemplates(),
    keys.roleTemplateDiff(),
    keys.roleEffective(),
    keys.effectiveExplain(),
    keys.decisionLog(),
    keys.invitationsList(),
    keys.apiKeysList(),
    keys.auditList(),
]

export const accessInvalidations = defineInvalidations(accessEndpoints, {
    setRole: ({ keys }) => accessQueryKeys(keys),
    setSuspension: ({ keys }) => accessQueryKeys(keys),
    setPassword: ({ keys }) => accessQueryKeys(keys),
    revokeSession: ({ keys }) => accessQueryKeys(keys),
    revokeAllSessions: ({ keys }) => accessQueryKeys(keys),
    deleteUser: ({ keys }) => accessQueryKeys(keys),
    createRole: ({ keys }) => accessQueryKeys(keys),
    updateRole: ({ keys }) => accessQueryKeys(keys),
    deleteRole: ({ keys }) => accessQueryKeys(keys),
    assignRole: ({ keys }) => accessQueryKeys(keys),
    unassignRole: ({ keys }) => accessQueryKeys(keys),
    createInvitation: ({ keys }) => accessQueryKeys(keys),
    revokeInvitation: ({ keys }) => accessQueryKeys(keys),
    resendInvitation: ({ keys }) => accessQueryKeys(keys),
    createApiKey: ({ keys }) => accessQueryKeys(keys),
    revokeApiKey: ({ keys }) => accessQueryKeys(keys),
    renameApiKey: ({ keys }) => accessQueryKeys(keys),
    rotateApiKey: ({ keys }) => accessQueryKeys(keys),
})
