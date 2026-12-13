'use client'

import { useMutation, useQueryClient } from '@tanstack/react-query'

import {
    groupRoleSchema,
    type GroupGrantInput,
    type GroupGrantView,
    type GroupRole,
} from '@deployer/bff-contracts/modules/group-access'
import { toast } from '@deployer/ui/dashboard'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query'

import { treeEndpoints } from '../endpoints'
import { treeInvalidations } from '../invalidations'

import type { QueryKey } from '@tanstack/react-query'

/**
 * Group access through the BFF's `groupAccess` namespace.
 *
 * `groupAccess.list` owns the grants set on one group; `groupAccess.effective` adds the ones
 * inherited from above. A write invalidates both: on success through
 * `treeInvalidations`, and on failure through the manual call kept in each
 * `onError` below (the old `onSettled` invalidation, preserved because a
 * refused write must still refresh the list it optimistically changed).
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
    return treeEndpoints.groupAccessList.queryKey({
        input: { params: { groupId } },
    })
}

/** The list, the inherited view and the person view all move when one grant changes. */
function invalidateGroupAccess(queryClient: ReturnType<typeof useQueryClient>) {
    void queryClient.invalidateQueries({
        queryKey: treeEndpoints.groupAccessList.key(),
    })
    void queryClient.invalidateQueries({
        queryKey: treeEndpoints.groupAccessEffective.key(),
    })
}

// ── reads ────────────────────────────────────────────────────────────────────

/** The grants held directly on this group. */
export function useGroupAccessGrants(groupId: string) {
    return useQuery({
        ...treeEndpoints.groupAccessList.queryOptions({
            input: { params: { groupId } },
        }),
    })
}

/** What reaches this group: everyone when `userId` is omitted, one person otherwise. */
export function useGroupEffectiveAccess(groupId: string, userId?: string) {
    return useQuery({
        ...treeEndpoints.groupAccessEffective.queryOptions({
            input: {
                params: { groupId },
                query: userId === undefined || userId === '' ? {} : { userId },
            },
        }),
    })
}

// ── writes ───────────────────────────────────────────────────────────────────

/**
 * Give a person or a platform role a group role. The new row appears in the group's list cache
 * before the request finishes; a failure puts the list back and says why.
 */
export function useGrantGroupAccess() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        treeEndpoints,
        treeInvalidations,
        queryClient
    )
    const createOptions = enhanced.groupAccessCreate.mutationOptions({
        onSuccess: (grant, _input, context) => {
            const createContext = context as CreateContext
            queryClient.setQueryData<GroupGrantList>(
                createContext.key,
                (current) =>
                    current === undefined
                        ? current
                        : {
                              grants: current.grants.map((entry) =>
                                  entry.id === createContext.id ? grant : entry
                              ),
                          }
            )
            toast.success('Access granted')
        },
    })
    return useMutation<GroupGrantView, Error, GroupGrantInput, CreateContext>({
        // `enhanced` erases the leaf's mutation-context generic, so only
        // `mutationFn`/`onSuccess` are taken from it (typed by `useMutation`
        // above); `onMutate`/`onError` sit beside them so `CreateContext`
        // types the optimistic-update callbacks.
        mutationFn: createOptions.mutationFn,
        onSuccess: createOptions.onSuccess,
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
            invalidateGroupAccess(queryClient)
        },
    })
}

/** Change the role on one direct grant. The table's role cell moves immediately. */
export function useUpdateGroupAccess() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        treeEndpoints,
        treeInvalidations,
        queryClient
    )
    return useMutation<GroupGrantAck, Error, UpdateVariables, ListContext>({
        // As in `useGrantGroupAccess`: `onSuccess` goes through
        // `mutationOptions` for invalidation; `onMutate`/`onError` sit
        // beside the spread so `ListContext` types them.
        ...enhanced.groupAccessUpdate.mutationOptions({
            onSuccess: () => {
                toast.success('Access changed')
            },
        }),
        onMutate: async (input) => {
            await queryClient.cancelQueries({
                queryKey: treeEndpoints.groupAccessList.key(),
            })
            const snapshots: GrantListSnapshot[] = queryClient
                .getQueriesData<GroupGrantList>({
                    queryKey: treeEndpoints.groupAccessList.key(),
                })
                .map(([key, data]) => ({ key, data }))
            const role = input.body.role
            if (role !== undefined) {
                const updatedAt = new Date().toISOString()
                queryClient.setQueriesData<GroupGrantList>(
                    { queryKey: treeEndpoints.groupAccessList.key() },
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
            invalidateGroupAccess(queryClient)
        },
    })
}

/** Remove one direct grant. The row disappears before the request finishes. */
export function useRemoveGroupAccess() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        treeEndpoints,
        treeInvalidations,
        queryClient
    )
    return useMutation<GroupGrantAck, Error, RemoveVariables, ListContext>({
        // As in `useGrantGroupAccess`: `onSuccess` goes through
        // `mutationOptions` for invalidation; `onMutate`/`onError` sit
        // beside the spread so `ListContext` types them.
        ...enhanced.groupAccessRemove.mutationOptions({
            onSuccess: () => {
                toast.success('Access removed')
            },
        }),
        onMutate: async (input) => {
            await queryClient.cancelQueries({
                queryKey: treeEndpoints.groupAccessList.key(),
            })
            const snapshots: GrantListSnapshot[] = queryClient
                .getQueriesData<GroupGrantList>({
                    queryKey: treeEndpoints.groupAccessList.key(),
                })
                .map(([key, data]) => ({ key, data }))
            queryClient.setQueriesData<GroupGrantList>(
                { queryKey: treeEndpoints.groupAccessList.key() },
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
            invalidateGroupAccess(queryClient)
        },
    })
}
