'use client'

import { orpc } from '@/lib/orpc'

/**
 * The Access section's oRPC procedures, flat by operation.
 *
 * `keyScopeProjects` / `keyScopeProject` are the projects reads the key-scope
 * picker uses (cross-domain reads, kept here so this domain's hooks need no
 * direct `orpc.*` access); they are never invalidated by access mutations.
 */
export const accessEndpoints = {
    overview: orpc.access.overview,
    usersList: orpc.access.users.list,
    userDetail: orpc.access.users.get,
    setRole: orpc.access.users.setRole,
    setSuspension: orpc.access.users.setSuspension,
    setPassword: orpc.access.users.setPassword,
    revokeSession: orpc.access.users.revokeSession,
    revokeAllSessions: orpc.access.users.revokeAllSessions,
    deleteUser: orpc.access.users.delete,
    rolesList: orpc.access.roles.list,
    roleAssignments: orpc.access.roles.assignments,
    roleScopeOptions: orpc.access.roles.scopeOptions,
    roleTemplates: orpc.access.roles.templates,
    roleTemplateDiff: orpc.access.roles.templateDiff,
    roleEffective: orpc.access.roles.effective,
    createRole: orpc.access.roles.create,
    updateRole: orpc.access.roles.update,
    deleteRole: orpc.access.roles.delete,
    assignRole: orpc.access.roles.assign,
    unassignRole: orpc.access.roles.unassign,
    effectiveExplain: orpc.access.effective,
    decisionLog: orpc.access.decisionLog,
    invitationsList: orpc.access.invitations.list,
    createInvitation: orpc.access.invitations.create,
    revokeInvitation: orpc.access.invitations.revoke,
    resendInvitation: orpc.access.invitations.resend,
    apiKeysList: orpc.access.keys.list,
    createApiKey: orpc.access.keys.create,
    revokeApiKey: orpc.access.keys.revoke,
    renameApiKey: orpc.access.keys.rename,
    rotateApiKey: orpc.access.keys.rotate,
    auditList: orpc.access.audit.list,
    auditExport: orpc.access.audit.export,
    simulate: orpc.access.simulate,
    keyScopeProjects: orpc.projects.list,
    keyScopeProject: orpc.projects.get,
} as const

export type AccessEndpoints = typeof accessEndpoints
