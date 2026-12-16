'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import type {
    AccessApiKey,
    AccessAuditExport,
    AccessInvitation,
    AccessOverview,
    AccessSimulation,
} from '@deployer/bff-contracts'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useInfiniteQuery, useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { accessEndpoints } from './endpoints'
import { accessInvalidations } from './invalidations'

import type { RoleScope } from './models/role-model'

/**
 * The Access section's data, one hook per screen read and one per action.
 *
 * Every mutation refreshes the whole `access` scope: a role change moves the people list, the
 * person, the overview counts and the audit log at once, and one scope is cheaper to get right
 * than five keys.
 */

// ── Reads ────────────────────────────────────────────────────────────────────

/** Who is looking, what they hold, whether they have confirmed with a passkey, and the counts. */
export function useAccessOverview() {
    return useQuery({
        ...accessEndpoints.overview.queryOptions(),
        // The step-up window is five minutes: refresh often enough that "unlocked" does not outlive it.
        refetchInterval: 30_000,
        placeholderData: keepPreviousData,
    })
}

export interface PeopleFilters {
    q: string
    role: string
    status: 'all' | 'suspended'
    sort: 'name' | 'email' | 'createdAt'
    direction: 'asc' | 'desc'
    limit: number
    offset: number
}

export function usePeople(filters: PeopleFilters) {
    return useQuery({
        ...accessEndpoints.usersList.queryOptions({
            input: {
                query: {
                    ...(filters.q === '' ? {} : { q: filters.q }),
                    ...(filters.role === '' ? {} : { role: filters.role }),
                    status: filters.status,
                    sort: filters.sort,
                    direction: filters.direction,
                    limit: filters.limit,
                    offset: filters.offset,
                },
            },
        }),
        placeholderData: keepPreviousData,
    })
}

export function usePerson(userId: string) {
    return useQuery({
        ...accessEndpoints.userDetail.queryOptions({
            input: { params: { id: userId } },
        }),
        // No `keepPreviousData`: this query is keyed by id, so carrying the previous person
        // across a navigation would render someone else's access facts under this URL.
    })
}

export function useRoleCatalogue() {
    return useQuery({
        ...accessEndpoints.rolesList.queryOptions(),
        placeholderData: keepPreviousData,
    })
}

export interface RoleAssignmentFilters {
    subjectId?: string | undefined
    roleId?: string | undefined
}

export function useRoleAssignments(filters: RoleAssignmentFilters = {}) {
    return useQuery({
        ...accessEndpoints.roleAssignments.queryOptions({
            input: {
                query: {
                    ...(filters.subjectId === undefined
                        ? {}
                        : { subjectId: filters.subjectId }),
                    ...(filters.roleId === undefined
                        ? {}
                        : { roleId: filters.roleId }),
                },
            },
        }),
        placeholderData: keepPreviousData,
    })
}

export function useRoleScopeOptions() {
    return useQuery({
        ...accessEndpoints.roleScopeOptions.queryOptions(),
        // The project/environment/node tree changes when another screen edits it; this
        // page reads it once per focus rather than polling the services.
        staleTime: 60_000,
    })
}

/**
 * The roles a custom role can start from, narrowed to the scope the editor is on.
 *
 * A template is a server fact (the identity catalogue); the editor never invents one. The scope
 * is part of the query key, so changing the picker re-reads the matching subset.
 */
export function useRoleTemplates(scope?: RoleScope) {
    return useQuery({
        ...accessEndpoints.roleTemplates.queryOptions({
            input: { query: scope === undefined ? {} : { scope } },
        }),
        // No `keepPreviousData`: carrying the previous scope's templates into a new scope would
        // offer a starting point the server no longer considers valid there.
        staleTime: 60_000,
    })
}

/** What one template would change on a role; `slug` is empty until a template is chosen. */
export function useRoleTemplateDiff(slug: string, roleId?: string) {
    return useQuery({
        ...accessEndpoints.roleTemplateDiff.queryOptions({
            input: {
                params: { slug },
                query: roleId === undefined ? {} : { roleId },
            },
        }),
        enabled: slug !== '',
    })
}

export function useRoleEffective(input: {
    subjectId: string
    scope: 'global' | 'project' | 'group' | 'environment' | 'node'
    scopeId?: string | undefined
}) {
    return useQuery({
        ...accessEndpoints.roleEffective.queryOptions({
            input: {
                query: {
                    subjectId: input.subjectId,
                    scope: input.scope,
                    ...(input.scopeId === undefined
                        ? {}
                        : { scopeId: input.scopeId }),
                },
            },
        }),
        enabled: input.subjectId !== '',
    })
}

/**
 * Why a subject holds what it holds at one scope, with the grants and the per-permission verdicts.
 *
 * One-shot: the preview is a question, not a feed. Blank inputs disable the read instead of
 * asking the service to resolve an empty subject.
 */
export function useEffectiveExplain(input: {
    subjectId: string
    scope: RoleScope
    scopeId?: string | undefined
    permission?: string | undefined
    requestIp?: string | undefined
    requestEnvironmentKind?: string | undefined
}) {
    const requestIp = (input.requestIp ?? '').trim()
    const requestEnvironmentKind = (input.requestEnvironmentKind ?? '').trim()
    return useQuery({
        ...accessEndpoints.effectiveExplain.queryOptions({
            input: {
                query: {
                    subjectId: input.subjectId,
                    scope: input.scope,
                    ...(input.scopeId === undefined || input.scopeId === ''
                        ? {}
                        : { scopeId: input.scopeId }),
                    ...(input.permission === undefined ||
                    input.permission.trim() === ''
                        ? {}
                        : { permission: input.permission.trim() }),
                    ...(requestIp === '' ? {} : { requestIp }),
                    ...(requestEnvironmentKind === ''
                        ? {}
                        : { requestEnvironmentKind }),
                },
            },
        }),
        enabled: input.subjectId.trim() !== '',
    })
}

/** The gate's recent decisions, newest first. Read-only and one-shot; nothing polls it. */
export function useDecisionLog(limit = 50) {
    return useQuery({
        ...accessEndpoints.decisionLog.queryOptions({
            input: { query: { limit } },
        }),
        placeholderData: keepPreviousData,
    })
}

export function useInvitations() {
    return useQuery({
        ...accessEndpoints.invitationsList.queryOptions(),
        placeholderData: keepPreviousData,
    })
}

export function useApiKeys() {
    return useQuery({
        ...accessEndpoints.apiKeysList.queryOptions(),
        placeholderData: keepPreviousData,
    })
}

/**
 * Projects and their environments, for the key-scope picker.
 *
 * A key's scope is a label the caller chooses for their own credential; the list
 * is the projects this caller can see, so the picker cannot offer a project the
 * account does not know about.
 */
export function useKeyScopeProjects() {
    return useQuery({
        ...accessEndpoints.keyScopeProjects.queryOptions({
            input: { query: { limit: 100, offset: 0 } },
        }),
        staleTime: 60_000,
    })
}

export function useKeyScopeEnvironments(projectId: string) {
    return useQuery({
        ...accessEndpoints.keyScopeProject.queryOptions({
            input: { params: { projectId } },
        }),
        enabled: projectId !== '',
        staleTime: 60_000,
    })
}

export interface AuditFilters {
    action?: string | undefined
    actorId?: string | undefined
    targetId?: string | undefined
    group?: 'sign-in' | 'created' | 'changed' | 'removed' | 'other' | undefined
    resource?:
        | 'people'
        | 'roles'
        | 'invitations'
        | 'keys'
        | 'sessions'
        | 'other'
        | undefined
    outcome?: 'success' | 'refused' | undefined
    from?: string | undefined
    to?: string | undefined
    correlationId?: string | undefined
    requestId?: string | undefined
    traceparent?: string | undefined
}

function present<T extends string>(value: T | undefined): value is T {
    return value !== undefined && value !== ''
}

/** Blank fields are left out: the service treats a present value as an exact match. */
function auditQuery(filters: AuditFilters) {
    return {
        ...(present(filters.action) ? { action: filters.action } : {}),
        ...(present(filters.actorId) ? { actorId: filters.actorId } : {}),
        ...(present(filters.targetId) ? { targetId: filters.targetId } : {}),
        ...(present(filters.group) ? { group: filters.group } : {}),
        ...(present(filters.resource) ? { resource: filters.resource } : {}),
        ...(present(filters.outcome) ? { outcome: filters.outcome } : {}),
        ...(present(filters.from) ? { from: filters.from } : {}),
        ...(present(filters.to) ? { to: filters.to } : {}),
        ...(present(filters.correlationId)
            ? { correlationId: filters.correlationId }
            : {}),
        ...(present(filters.requestId) ? { requestId: filters.requestId } : {}),
        ...(present(filters.traceparent)
            ? { traceparent: filters.traceparent }
            : {}),
    }
}

/** The audit log, newest first, paged by the id cursor so rows do not shift while new ones arrive. */
export function useAuditLog(filters: AuditFilters) {
    return useInfiniteQuery(
        accessEndpoints.auditList.infiniteOptions({
            input: (beforeId: number | undefined) => ({
                query: {
                    ...auditQuery(filters),
                    ...(beforeId === undefined ? {} : { beforeId }),
                    limit: 50,
                },
            }),
            initialPageParam: undefined as number | undefined,
            getNextPageParam: (last) => last.nextBeforeId ?? undefined,
            placeholderData: keepPreviousData,
        })
    )
}

// ── Capabilities and step-up ─────────────────────────────────────────────────

export interface AccessCapabilities {
    /** `false` until the overview has answered once. */
    known: boolean
    /**
     * Whether the caller holds a capability. While it is unknown this says yes: the control stays
     * usable and the server, which is the authority, refuses what the caller may not do.
     */
    can: (capability: string) => boolean
    viewer: AccessOverview['viewer'] | undefined
}

export function useAccessCapabilities(): AccessCapabilities {
    const overview = useAccessOverview()
    const viewer = overview.data?.viewer
    return {
        known: viewer !== undefined,
        can: (capability) =>
            viewer === undefined || viewer.capabilities.includes(capability),
        viewer,
    }
}

export type StepUpState =
    | { kind: 'unlocked'; expiresAt: string | null }
    | { kind: 'needed'; steppedUp: boolean }
    | { kind: 'unknown' }

/**
 * Whether critical actions are unlocked for this session. `unknown` means the status could not be
 * read: the actions stay available and the server asks if it needs the proof.
 */
export function useStepUp(): StepUpState {
    const overview = useAccessOverview()
    const stepUp = overview.data?.stepUp
    if (stepUp === undefined || stepUp === null) return { kind: 'unknown' }
    const live =
        stepUp.critical &&
        (stepUp.expiresAt === null ||
            Date.parse(stepUp.expiresAt) > new Date().getTime())
    return live
        ? { kind: 'unlocked', expiresAt: stepUp.expiresAt }
        : { kind: 'needed', steppedUp: stepUp.steppedUp }
}

// ── People actions ───────────────────────────────────────────────────────────

export function useChangeRole(onDone?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        accessEndpoints,
        accessInvalidations,
        qc
    )
    return useMutationToast({
        ...accessEndpoints.setRole.mutationOptions(),
        label: 'Change role',
        success: 'Role changed',
        onSuccess: enhanced.setRole.withInvalidationOnSuccess(() => onDone?.()),
    })
}

export function useSuspension(suspended: boolean, onDone?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        accessEndpoints,
        accessInvalidations,
        qc
    )
    return useMutationToast({
        ...accessEndpoints.setSuspension.mutationOptions(),
        label: suspended ? 'Suspend person' : 'Reinstate person',
        success: suspended ? 'Person suspended' : 'Person reinstated',
        onSuccess: enhanced.setSuspension.withInvalidationOnSuccess(() =>
            onDone?.()
        ),
    })
}

export function useSetPassword(onDone?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        accessEndpoints,
        accessInvalidations,
        qc
    )
    return useMutationToast({
        ...accessEndpoints.setPassword.mutationOptions(),
        label: 'Set password',
        success: 'Password set',
        onSuccess: enhanced.setPassword.withInvalidationOnSuccess(() =>
            onDone?.()
        ),
    })
}

export function useRevokeSession(onDone?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        accessEndpoints,
        accessInvalidations,
        qc
    )
    return useMutationToast({
        ...accessEndpoints.revokeSession.mutationOptions(),
        label: 'Revoke session',
        success: 'Session revoked',
        onSuccess: enhanced.revokeSession.withInvalidationOnSuccess(() =>
            onDone?.()
        ),
    })
}

export function useRevokeAllSessions(onDone?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        accessEndpoints,
        accessInvalidations,
        qc
    )
    return useMutationToast({
        ...accessEndpoints.revokeAllSessions.mutationOptions(),
        label: 'Revoke all sessions',
        success: 'All sessions revoked',
        onSuccess: enhanced.revokeAllSessions.withInvalidationOnSuccess(() =>
            onDone?.()
        ),
    })
}

export function useDeletePerson(onDone?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        accessEndpoints,
        accessInvalidations,
        qc
    )
    return useMutationToast({
        ...accessEndpoints.deleteUser.mutationOptions(),
        label: 'Delete person',
        success: 'Person deleted',
        onSuccess: enhanced.deleteUser.withInvalidationOnSuccess(() =>
            onDone?.()
        ),
    })
}

// ── Role actions ─────────────────────────────────────────────────────────────

export function useCreateRole(onDone?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        accessEndpoints,
        accessInvalidations,
        qc
    )
    return useMutationToast({
        ...accessEndpoints.createRole.mutationOptions(),
        label: 'Create role',
        success: 'Role created',
        onSuccess: enhanced.createRole.withInvalidationOnSuccess(() =>
            onDone?.()
        ),
    })
}

export function useUpdateRole(onDone?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        accessEndpoints,
        accessInvalidations,
        qc
    )
    return useMutationToast({
        ...accessEndpoints.updateRole.mutationOptions(),
        label: 'Save role',
        success: 'Role saved',
        onSuccess: enhanced.updateRole.withInvalidationOnSuccess(() =>
            onDone?.()
        ),
    })
}

export function useDeleteRole(onDone?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        accessEndpoints,
        accessInvalidations,
        qc
    )
    return useMutationToast({
        ...accessEndpoints.deleteRole.mutationOptions(),
        label: 'Delete role',
        success: 'Role deleted',
        onSuccess: enhanced.deleteRole.withInvalidationOnSuccess(() =>
            onDone?.()
        ),
    })
}

export function useAssignRole(onDone?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        accessEndpoints,
        accessInvalidations,
        qc
    )
    return useMutationToast({
        ...accessEndpoints.assignRole.mutationOptions(),
        label: 'Assign role',
        success: 'Role assigned',
        onSuccess: enhanced.assignRole.withInvalidationOnSuccess(() =>
            onDone?.()
        ),
    })
}

export function useUnassignRole(onDone?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        accessEndpoints,
        accessInvalidations,
        qc
    )
    return useMutationToast({
        ...accessEndpoints.unassignRole.mutationOptions(),
        label: 'Remove assignment',
        success: 'Assignment removed',
        onSuccess: enhanced.unassignRole.withInvalidationOnSuccess(() =>
            onDone?.()
        ),
    })
}

/**
 * Preview a grant or revoke.
 *
 * A POST because the change is typed, not because it writes: identity evaluates it against the
 * same merge the gate uses and answers `applied: false`. Nothing is invalidated, because nothing
 * changed — refreshing the access scope here would imply a write that never happened.
 */
export function useSimulateAccess(
    onDone?: (simulation: AccessSimulation) => void
) {
    return useMutationToast({
        ...accessEndpoints.simulate.mutationOptions(),
        label: 'Preview access change',
        success: 'Preview computed — nothing was saved',
        onSuccess: (simulation) => {
            onDone?.(simulation)
        },
    })
}

// ── Invitation and key actions ───────────────────────────────────────────────

export function useInvite(
    onIssued: (issued: {
        token: string
        invitation: AccessInvitation
        emailDelivered: boolean
        emailReason: string | null
    }) => void
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        accessEndpoints,
        accessInvalidations,
        qc
    )
    return useMutationToast({
        ...accessEndpoints.createInvitation.mutationOptions(),
        label: 'Create invitation',
        success: 'Invitation created',
        onSuccess: enhanced.createInvitation.withInvalidationOnSuccess(
            (issued) => {
                onIssued(issued)
            }
        ),
    })
}

export function useRevokeInvitation(onDone?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        accessEndpoints,
        accessInvalidations,
        qc
    )
    return useMutationToast({
        ...accessEndpoints.revokeInvitation.mutationOptions(),
        label: 'Revoke invitation',
        success: 'Invitation revoked',
        onSuccess: enhanced.revokeInvitation.withInvalidationOnSuccess(() =>
            onDone?.()
        ),
    })
}

export function useResendInvitation(
    onResent: (issued: {
        token: string
        invitation: AccessInvitation
        emailDelivered: boolean
        emailReason: string | null
    }) => void
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        accessEndpoints,
        accessInvalidations,
        qc
    )
    return useMutationToast({
        ...accessEndpoints.resendInvitation.mutationOptions(),
        label: 'Resend invitation',
        success: 'Invitation resent',
        onSuccess: enhanced.resendInvitation.withInvalidationOnSuccess(
            (issued) => {
                onResent(issued)
            }
        ),
    })
}

export function useMintKey(
    onMinted: (key: string, apiKey: AccessApiKey) => void
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        accessEndpoints,
        accessInvalidations,
        qc
    )
    return useMutationToast({
        ...accessEndpoints.createApiKey.mutationOptions(),
        label: 'Create API key',
        success: 'API key created',
        onSuccess: enhanced.createApiKey.withInvalidationOnSuccess((minted) => {
            const result = minted
            onMinted(result.key, result.apiKey)
        }),
    })
}

export function useRevokeKey(onDone?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        accessEndpoints,
        accessInvalidations,
        qc
    )
    return useMutationToast({
        ...accessEndpoints.revokeApiKey.mutationOptions(),
        label: 'Revoke API key',
        success: 'API key revoked',
        onSuccess: enhanced.revokeApiKey.withInvalidationOnSuccess(() =>
            onDone?.()
        ),
    })
}

export function useRenameKey(onDone?: (name: string) => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        accessEndpoints,
        accessInvalidations,
        qc
    )
    return useMutationToast({
        ...accessEndpoints.renameApiKey.mutationOptions(),
        label: 'Rename API key',
        success: 'API key renamed',
        onSuccess: enhanced.renameApiKey.withInvalidationOnSuccess((key) =>
            onDone?.((key as { name: string }).name)
        ),
    })
}

export function useRotateKey(
    onMinted: (key: string, apiKey: AccessApiKey) => void
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        accessEndpoints,
        accessInvalidations,
        qc
    )
    return useMutationToast({
        ...accessEndpoints.rotateApiKey.mutationOptions(),
        label: 'Rotate API key',
        success:
            'API key rotated; the old key keeps working until the overlap ends',
        onSuccess: enhanced.rotateApiKey.withInvalidationOnSuccess((minted) => {
            const result = minted
            onMinted(result.key, result.apiKey)
        }),
    })
}

// ── Audit export ─────────────────────────────────────────────────────────────

/** Exports every row the filters select, not only the rows scrolled into view. */
export function useAuditExport(
    onExported: (result: AccessAuditExport) => void
) {
    return useMutationToast({
        mutationFn: (filters: AuditFilters) =>
            accessEndpoints.auditExport.call({ query: auditQuery(filters) }),
        label: 'Export audit log',
        success: (result) =>
            result.truncated
                ? `Audit log exported: first ${String(result.rows)} rows`
                : 'Audit log exported',
        onSuccess: (result) => {
            onExported(result)
        },
    })
}
