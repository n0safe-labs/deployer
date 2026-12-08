'use client'

import { useMutation, useQueryClient } from '@tanstack/react-query'

import {
    groupRoleSchema,
    type GroupGrantInput,
    type GroupGrantView,
    type GroupRole,
} from '@deployer/bff-contracts/modules/group-access'
import { toast } from '@deployer/ui/dashboard'

import { orpc } from '@/lib/orpc'
import { useQuery } from '@/lib/query'

import type { QueryKey } from '@tanstack/react-query'

/**
 * Group access through the BFF's `groupAccess` namespace.
 *
 * `groupAccess.list` owns the grants set on one group; `groupAccess.effective` adds the ones
 * inherited from above. A write invalidates both.
 */
export { groupRoleSchema }
export type { GroupGrantView, GroupRole }

interface GroupGrantList {
    grants: GroupGrantView[]
}

interface GrantListSnapshot {
    key: QueryKey
    data: GroupGrantList | undefined
}

/** The update and remove procedures answer with `groupAckSchema`. */
interface GroupGrantAck {
    ok: true
}

interface CreateContext {
    key: QueryKey
    previous: GroupGrantList | undefined
    id: string
}

interface ListContext {
    snapshots: GrantListSnapshot[]
}

interface UpdateVariables {
    params: { grantId: string }
    body: { role?: GroupRole }
}

interface RemoveVariables {
    params: { grantId: string }
}

/** A temporary id for the optimistic row; the API's grant replaces it on the next read. */
function optimisticId(): string {
    if (
        typeof crypto !== 'undefined' &&
        typeof crypto.randomUUID === 'function'
    ) {
        return crypto.randomUUID()
    }
    return `optimistic-${Date.now().toString(36)}`
}

function listKey(groupId: string): QueryKey {
    return orpc.groupAccess.list.queryKey({ input: { params: { groupId } } })
}

/** The list, the inherited view and the person view all move when one grant changes. */
function invalidateGroupAccess(queryClient: ReturnType<typeof useQueryClient>) {
    void queryClient.invalidateQueries({ queryKey: orpc.groupAccess.list.key() })
    void queryClient.invalidateQueries({
        queryKey: orpc.groupAccess.effective.key(),
    })
}

// ── reads ────────────────────────────────────────────────────────────────────

/** The grants held directly on this group. */
export function useGroupAccessGrants(groupId: string) {
    return useQuery(
        orpc.groupAccess.list.queryOptions({
            input: { params: { groupId } },
        })
    )
}

/** What reaches this group: everyone when `userId` is omitted, one person otherwise. */
export function useGroupEffectiveAccess(groupId: string, userId?: string) {
    return useQuery(
        orpc.groupAccess.effective.queryOptions({
            input: {
                params: { groupId },
                query: userId === undefined || userId === '' ? {} : { userId },
            },
        })
    )
}

// ── writes ───────────────────────────────────────────────────────────────────

/**
 * Give a person or a platform role a group role. The new row appears in the group's list cache
 * before the request finishes; a failure puts the list back and says why.
 */
export function useGrantGroupAccess() {
    const queryClient = useQueryClient()
    return useMutation<
        GroupGrantView,
        Error,
        GroupGrantInput,
        CreateContext
    >({
        ...orpc.groupAccess.create.mutationOptions(),
        onMutate: async (input) => {
            const key = listKey(input.groupId)
            await queryClient.cancelQueries({ queryKey: key })
            const previous = queryClient.getQueryData<GroupGrantList>(key)
            const now = new Date().toISOString()
            const id = optimisticId()
            const optimistic: GroupGrantView = {
                id,
                groupId: input.groupId,
                subjectType: input.subjectType,
                subjectId: input.subjectId,
                role: input.role,
                createdBy: 'pending',
                createdAt: now,
                updatedAt: now,
            }
            queryClient.setQueryData<GroupGrantList>(key, {
                grants: [...(previous?.grants ?? []), optimistic],
            })
            return { key, previous, id }
        },
        onError: (error, _input, context) => {
            if (context !== undefined) {
                if (context.previous === undefined) {
                    queryClient.setQueryData<GroupGrantList>(
                        context.key,
                        (current) =>
                            current === undefined
                                ? current
                                : {
                                      grants: current.grants.filter(
                                          (grant) => grant.id !== context.id
                                      ),
                                  }
                    )
                } else {
                    queryClient.setQueryData(context.key, context.previous)
                }
            }
            toast.error(error.message)
        },
        onSuccess: (grant, _input, context) => {
            if (context !== undefined) {
                queryClient.setQueryData<GroupGrantList>(
                    context.key,
                    (current) =>
                        current === undefined
                            ? current
                            : {
                                  grants: current.grants.map((entry) =>
                                      entry.id === context.id ? grant : entry
                                  ),
                              }
                )
            }
            toast.success('Access granted')
        },
        onSettled: () => {
            invalidateGroupAccess(queryClient)
        },
    })
}

/** Change the role on one direct grant. The table's role cell moves immediately. */
export function useUpdateGroupAccess() {
    const queryClient = useQueryClient()
    return useMutation<GroupGrantAck, Error, UpdateVariables, ListContext>({
        ...orpc.groupAccess.update.mutationOptions(),
        onMutate: async (input) => {
            await queryClient.cancelQueries({
                queryKey: orpc.groupAccess.list.key(),
            })
            const snapshots: GrantListSnapshot[] = queryClient
                .getQueriesData<GroupGrantList>({
                    queryKey: orpc.groupAccess.list.key(),
                })
                .map(([key, data]) => ({ key, data }))
            const role = input.body.role
            if (role !== undefined) {
                const updatedAt = new Date().toISOString()
                queryClient.setQueriesData<GroupGrantList>(
                    { queryKey: orpc.groupAccess.list.key() },
                    (current) =>
                        current === undefined
                            ? current
                            : {
                                  grants: current.grants.map((grant) =>
                                      grant.id === input.params.grantId
                                          ? { ...grant, role, updatedAt }
                                          : grant
                                  ),
                              }
                )
            }
            return { snapshots }
        },
        onError: (error, _input, context) => {
            for (const snapshot of context?.snapshots ?? []) {
                queryClient.setQueryData(snapshot.key, snapshot.data)
            }
            toast.error(error.message)
        },
        onSuccess: () => {
            toast.success('Access changed')
        },
        onSettled: () => {
            invalidateGroupAccess(queryClient)
        },
    })
}

/** Remove one direct grant. The row disappears before the request finishes. */
export function useRemoveGroupAccess() {
    const queryClient = useQueryClient()
    return useMutation<GroupGrantAck, Error, RemoveVariables, ListContext>({
        ...orpc.groupAccess.remove.mutationOptions(),
        onMutate: async (input) => {
            await queryClient.cancelQueries({
                queryKey: orpc.groupAccess.list.key(),
            })
            const snapshots: GrantListSnapshot[] = queryClient
                .getQueriesData<GroupGrantList>({
                    queryKey: orpc.groupAccess.list.key(),
                })
                .map(([key, data]) => ({ key, data }))
            queryClient.setQueriesData<GroupGrantList>(
                { queryKey: orpc.groupAccess.list.key() },
                (current) =>
                    current === undefined
                        ? current
                        : {
                              grants: current.grants.filter(
                                  (grant) => grant.id !== input.params.grantId
                              ),
                          }
            )
            return { snapshots }
        },
        onError: (error, _input, context) => {
            for (const snapshot of context?.snapshots ?? []) {
                queryClient.setQueryData(snapshot.key, snapshot.data)
            }
            toast.error(error.message)
        },
        onSuccess: () => {
            toast.success('Access removed')
        },
        onSettled: () => {
            invalidateGroupAccess(queryClient)
        },
    })
}
