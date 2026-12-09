'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import type {
    DatabaseBranch,
    DatabaseBranchCloneInput,
    DatabaseBranchCreateInput,
    DatabaseBranchMode,
} from '@deployer/bff-contracts'

import { orpc, orpcClient } from '@/lib/orpc'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/use-mutation-toast'

/**
 * The database detail screen's branch data.
 *
 * Every procedure is the runtime's branch contract forwarded by the BFF. The
 * runtime owns the dump/restore, the honest status and the expiry sweeper;
 * these hooks read one screen shape and invalidate the database scope after a
 * write. Nothing here polls: the panel is re-read after an action or refresh.
 */

const DATABASES = [orpc.databases.key()] as const

export function useDatabaseBranches(databaseId: string) {
    return useQuery({
        ...orpc.databases.branches.listForSource.queryOptions({
            input: {
                params: { id: databaseId },
                query: { limit: 100 },
            },
        }),
        placeholderData: keepPreviousData,
        enabled: databaseId !== '',
    })
}

export function useDatabaseBranch(branchId: string) {
    return useQuery({
        ...orpc.databases.branches.get.queryOptions({
            input: { params: { branchId } },
        }),
        placeholderData: keepPreviousData,
        enabled: branchId !== '',
    })
}

export interface CreateDatabaseBranchFormInput {
    name: string
    mode: DatabaseBranchMode
    ttlSeconds?: number
    backupExecutionId?: string
    pitrTargetAt?: Date
}

/** A failed restore is an error to the person, but the failed row is kept. */
function assertBranchReady(branch: DatabaseBranch): DatabaseBranch {
    if (branch.status === 'failed') {
        throw new Error(
            branch.lastError ??
                'The runtime recorded the branch as failed without a reason'
        )
    }
    return branch
}

export function useCreateDatabaseBranch(databaseId: string) {
    const queryClient = useQueryClient()
    return useMutationToast<
        DatabaseBranch,
        Error,
        CreateDatabaseBranchFormInput
    >({
        label: 'Create branch',
        success: (branch) =>
            branch.status === 'ready'
                ? `${branch.name} ready`
                : `${branch.name} is ${branch.status}`,
        mutationFn: async (input: CreateDatabaseBranchFormInput) => {
            const body: DatabaseBranchCreateInput = {
                name: input.name,
                mode: input.mode,
                ...(input.ttlSeconds === undefined
                    ? {}
                    : { ttlSeconds: input.ttlSeconds }),
                ...(input.backupExecutionId === undefined
                    ? {}
                    : { backupExecutionId: input.backupExecutionId }),
                ...(input.pitrTargetAt === undefined
                    ? {}
                    : { pitrTargetAt: input.pitrTargetAt }),
            }
            const branch = await orpcClient.databases.branches.create({
                params: { id: databaseId },
                body,
            })
            return assertBranchReady(branch)
        },
        invalidate: DATABASES,
        onError: () => {
            // A restore that ran and failed is still a row worth showing.
            void queryClient.invalidateQueries({
                queryKey: orpc.databases.key(),
            })
        },
    })
}

export function useDeleteDatabaseBranch() {
    return useMutationToast({
        label: 'Delete branch',
        success: (result) => result.message,
        mutationFn: (branchId: string) =>
            orpcClient.databases.branches.delete({
                params: { branchId },
            }),
        invalidate: DATABASES,
    })
}

export function useCloneDatabaseBranch() {
    const queryClient = useQueryClient()
    return useMutationToast<
        DatabaseBranch,
        Error,
        DatabaseBranchCloneInput & { branchId: string }
    >({
        label: 'Clone branch',
        success: (branch) =>
            branch.status === 'ready'
                ? `${branch.name} cloned`
                : `${branch.name} is ${branch.status}`,
        mutationFn: async (input) => {
            const branch = await orpcClient.databases.branches.clone({
                params: { branchId: input.branchId },
                body: {
                    ...(input.name === undefined ? {} : { name: input.name }),
                    ...(input.ttlSeconds === undefined
                        ? {}
                        : { ttlSeconds: input.ttlSeconds }),
                },
            })
            return assertBranchReady(branch)
        },
        invalidate: DATABASES,
        onError: () => {
            void queryClient.invalidateQueries({
                queryKey: orpc.databases.key(),
            })
        },
    })
}

/**
 * Run the expiry policy for this source now. The same work runs on the
 * runtime's periodic sweeper; this is the operator's on-demand read.
 */
export function useExpireDatabaseBranches(databaseId: string) {
    return useMutationToast({
        label: 'Expire branches',
        success: (result) =>
            `${String(result.expired)} expired · ${String(result.failed)} failed`,
        mutationFn: () =>
            orpcClient.databases.branches.expire({
                params: { id: databaseId },
            }),
        invalidate: DATABASES,
    })
}

/** The backup choices the create dialog can restore from. */
export function useBranchBackupChoices(databaseId: string) {
    return useQuery({
        ...orpc.databases.backupExecutionList.queryOptions({
            input: { query: { databaseId, limit: 50 } },
        }),
        placeholderData: keepPreviousData,
        enabled: databaseId !== '',
    })
}
