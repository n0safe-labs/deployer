'use client'

import { keepPreviousData } from '@tanstack/react-query'

import type {
    AccessApiKey,
    AccessAuditExport,
    AccessInvitation,
    AccessOverview,
    AccessSimulation,
} from '@deployer/bff-contracts'

import { orpc, orpcClient } from '@/lib/orpc'
import { useInfiniteQuery, useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/use-mutation-toast'

import type { RoleScope } from './role-model'

/**
 * The Access section's data, one hook per screen read and one per action.
 *
 * Every mutation refreshes the whole `access` scope: a role change moves the people list, the
 * person, the overview counts and the audit log at once, and one scope is cheaper to get right
 * than five keys.
 */

const ACCESS_SCOPE = () => [orpc.access.key()]

// ── Reads ────────────────────────────────────────────────────────────────────

/** Who is looking, what they hold, whether they have confirmed with a passkey, and the counts. */
export function useAccessOverview() {
    return useQuery({
        ...orpc.access.overview.queryOptions(),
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
        ...orpc.access.users.list.queryOptions({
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
        ...orpc.access.users.get.queryOptions({
            input: { params: { id: userId } },
        }),
        // No `keepPreviousData`: this query is keyed by id, so carrying the previous person
        // across a navigation would render someone else's access facts under this URL.
    })
}

export function useRoleCatalogue() {
    return useQuery({
        ...orpc.access.roles.list.queryOptions(),
        placeholderData: keepPreviousData,
    })
}

export interface RoleAssignmentFilters {
    subjectId?: string | undefined
    roleId?: string | undefined
}

export function useRoleAssignments(filters: RoleAssignmentFilters = {}) {
    return useQuery({
        ...orpc.access.roles.assignments.queryOptions({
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
        ...orpc.access.roles.scopeOptions.queryOptions(),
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
        ...orpc.access.roles.templates.queryOptions({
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
        ...orpc.access.roles.templateDiff.queryOptions({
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
        ...orpc.access.roles.effective.queryOptions({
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
}) {
    return useQuery({
        ...orpc.access.effective.queryOptions({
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
                },
            },
        }),
        enabled: input.subjectId.trim() !== '',
    })
}

/** The gate's recent decisions, newest first. Read-only and one-shot; nothing polls it. */
export function useDecisionLog(limit = 50) {
    return useQuery({
        ...orpc.access.decisionLog.queryOptions({
            input: { query: { limit } },
        }),
        placeholderData: keepPreviousData,
    })
}

export function useInvitations() {
    return useQuery({
        ...orpc.access.invitations.list.queryOptions(),
        placeholderData: keepPreviousData,
    })
}

export function useApiKeys() {
    return useQuery({
        ...orpc.access.keys.list.queryOptions(),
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
        ...orpc.projects.list.queryOptions({
            input: { query: { limit: 100, offset: 0 } },
        }),
        staleTime: 60_000,
    })
}

export function useKeyScopeEnvironments(projectId: string) {
    return useQuery({
        ...orpc.projects.get.queryOptions({
            input: { params: { projectId } },
        }),
        enabled: projectId !== '',
        staleTime: 60_000,
    })
}

export interface AuditFilters {
    action: string
    actorId: string
    targetId: string
}

/** Blank fields are left out: the service treats a present value as an exact match. */
function auditQuery(filters: AuditFilters) {
    return {
        ...(filters.action === '' ? {} : { action: filters.action }),
        ...(filters.actorId === '' ? {} : { actorId: filters.actorId }),
        ...(filters.targetId === '' ? {} : { targetId: filters.targetId }),
    }
}

/** The audit log, newest first, paged by the id cursor so rows do not shift while new ones arrive. */
export function useAuditLog(filters: AuditFilters) {
    return useInfiniteQuery(
        orpc.access.audit.list.infiniteOptions({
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
    return useMutationToast({
        ...orpc.access.users.setRole.mutationOptions(),
        label: 'Change role',
        success: 'Role changed',
        invalidate: ACCESS_SCOPE(),
        onSuccess: () => onDone?.(),
    })
}

export function useSuspension(suspended: boolean, onDone?: () => void) {
    return useMutationToast({
        ...orpc.access.users.setSuspension.mutationOptions(),
        label: suspended ? 'Suspend person' : 'Reinstate person',
        success: suspended ? 'Person suspended' : 'Person reinstated',
        invalidate: ACCESS_SCOPE(),
        onSuccess: () => onDone?.(),
    })
}

export function useSetPassword(onDone?: () => void) {
    return useMutationToast({
        ...orpc.access.users.setPassword.mutationOptions(),
        label: 'Set password',
        success: 'Password set',
        invalidate: ACCESS_SCOPE(),
        onSuccess: () => onDone?.(),
    })
}

export function useRevokeSession(onDone?: () => void) {
    return useMutationToast({
        ...orpc.access.users.revokeSession.mutationOptions(),
        label: 'Revoke session',
        success: 'Session revoked',
        invalidate: ACCESS_SCOPE(),
        onSuccess: () => onDone?.(),
    })
}

export function useDeletePerson(onDone?: () => void) {
    return useMutationToast({
        ...orpc.access.users.delete.mutationOptions(),
        label: 'Delete person',
        success: 'Person deleted',
        invalidate: ACCESS_SCOPE(),
        onSuccess: () => onDone?.(),
    })
}

// ── Role actions ─────────────────────────────────────────────────────────────

export function useCreateRole(onDone?: () => void) {
    return useMutationToast({
        ...orpc.access.roles.create.mutationOptions(),
        label: 'Create role',
        success: 'Role created',
        invalidate: ACCESS_SCOPE(),
        onSuccess: () => onDone?.(),
    })
}

export function useUpdateRole(onDone?: () => void) {
    return useMutationToast({
        ...orpc.access.roles.update.mutationOptions(),
        label: 'Save role',
        success: 'Role saved',
        invalidate: ACCESS_SCOPE(),
        onSuccess: () => onDone?.(),
    })
}

export function useDeleteRole(onDone?: () => void) {
    return useMutationToast({
        ...orpc.access.roles.delete.mutationOptions(),
        label: 'Delete role',
        success: 'Role deleted',
        invalidate: ACCESS_SCOPE(),
        onSuccess: () => onDone?.(),
    })
}

export function useAssignRole(onDone?: () => void) {
    return useMutationToast({
        ...orpc.access.roles.assign.mutationOptions(),
        label: 'Assign role',
        success: 'Role assigned',
        invalidate: ACCESS_SCOPE(),
        onSuccess: () => onDone?.(),
    })
}

export function useUnassignRole(onDone?: () => void) {
    return useMutationToast({
        ...orpc.access.roles.unassign.mutationOptions(),
        label: 'Remove assignment',
        success: 'Assignment removed',
        invalidate: ACCESS_SCOPE(),
        onSuccess: () => onDone?.(),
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
        ...orpc.access.simulate.mutationOptions(),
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
    return useMutationToast({
        ...orpc.access.invitations.create.mutationOptions(),
        label: 'Create invitation',
        success: 'Invitation created',
        invalidate: ACCESS_SCOPE(),
        onSuccess: (issued) => {
            onIssued(issued)
        },
    })
}

export function useRevokeInvitation(onDone?: () => void) {
    return useMutationToast({
        ...orpc.access.invitations.revoke.mutationOptions(),
        label: 'Revoke invitation',
        success: 'Invitation revoked',
        invalidate: ACCESS_SCOPE(),
        onSuccess: () => onDone?.(),
    })
}

export function useMintKey(
    onMinted: (key: string, apiKey: AccessApiKey) => void
) {
    return useMutationToast({
        ...orpc.access.keys.create.mutationOptions(),
        label: 'Create API key',
        success: 'API key created',
        invalidate: ACCESS_SCOPE(),
        onSuccess: (minted) => {
            onMinted(minted.key, minted.apiKey)
        },
    })
}

export function useRevokeKey(onDone?: () => void) {
    return useMutationToast({
        ...orpc.access.keys.revoke.mutationOptions(),
        label: 'Revoke API key',
        success: 'API key revoked',
        invalidate: ACCESS_SCOPE(),
        onSuccess: () => onDone?.(),
    })
}

export function useRenameKey(onDone?: (name: string) => void) {
    return useMutationToast({
        ...orpc.access.keys.rename.mutationOptions(),
        label: 'Rename API key',
        success: 'API key renamed',
        invalidate: ACCESS_SCOPE(),
        onSuccess: (key) => onDone?.(key.name),
    })
}

export function useRotateKey(
    onMinted: (key: string, apiKey: AccessApiKey) => void
) {
    return useMutationToast({
        ...orpc.access.keys.rotate.mutationOptions(),
        label: 'Rotate API key',
        success:
            'API key rotated; the old key keeps working until the overlap ends',
        invalidate: ACCESS_SCOPE(),
        onSuccess: (minted) => {
            onMinted(minted.key, minted.apiKey)
        },
    })
}

// ── Audit export ─────────────────────────────────────────────────────────────

/** Exports every row the filters select, not only the rows scrolled into view. */
export function useAuditExport(
    onExported: (result: AccessAuditExport) => void
) {
    return useMutationToast({
        mutationFn: (filters: AuditFilters) =>
            orpcClient.access.audit.export({ query: auditQuery(filters) }),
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
