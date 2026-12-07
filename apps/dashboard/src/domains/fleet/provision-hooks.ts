'use client'

import { keepPreviousData } from '@tanstack/react-query'

import type { ProvisioningOverview } from '@deployer/bff-contracts'
import type {
    CloudAccountView,
    CloudServerView,
    CreateCloudAccountInput,
    CreateCloudServerInput,
    UpdateCloudAccountInput,
} from '@deployer/bff-contracts'

import { orpc, orpcClient } from '@/lib/orpc'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/use-mutation-toast'

const PROVISIONING = [orpc.provisioning.key()] as const

/** The one read the Provision page renders: accounts, servers and join readiness. */
export function useProvisioningOverview() {
    return useQuery({
        ...orpc.provisioning.overview.queryOptions(),
        refetchInterval: 15_000,
        placeholderData: keepPreviousData,
    })
}

/** Regions, sizes and images for one account. Kept out of the overview because it is a live provider read. */
export function useProvisioningOptions(
    accountId: string | null,
    region: string | undefined
) {
    return useQuery({
        ...orpc.provisioning.options.queryOptions({
            input: {
                query: {
                    accountId: accountId ?? '',
                    ...(region === undefined || region === ''
                        ? {}
                        : { region }),
                },
            },
        }),
        enabled: accountId !== null && accountId !== '',
        placeholderData: keepPreviousData,
    })
}

export function useCreateCloudAccount() {
    return useMutationToast<CloudAccountView, Error, CreateCloudAccountInput>({
        label: 'Add cloud account',
        success: (account) => `${account.label} added`,
        mutationFn: (input) => orpcClient.provisioning.createAccount(input),
        invalidate: PROVISIONING,
    })
}

export function useUpdateCloudAccount() {
    return useMutationToast<
        CloudAccountView,
        Error,
        UpdateCloudAccountInput & { id: string }
    >({
        label: 'Save cloud account',
        success: (account) => `${account.label} saved`,
        mutationFn: (input) => orpcClient.provisioning.updateAccount(input),
        invalidate: PROVISIONING,
    })
}

export function useDeleteCloudAccount() {
    return useMutationToast({
        label: 'Delete cloud account',
        success: 'Cloud account deleted',
        mutationFn: (id: string) =>
            orpcClient.provisioning.deleteAccount({ id }),
        invalidate: PROVISIONING,
    })
}

export function useValidateCloudAccount() {
    return useMutationToast({
        label: 'Test cloud account',
        success: (result) =>
            result.valid
                ? 'The provider accepted the token'
                : (result.detail ?? 'The provider refused the token'),
        mutationFn: (id: string) =>
            orpcClient.provisioning.validateAccount({ id }),
    })
}

export function useCreateCloudServer() {
    return useMutationToast<CloudServerView, Error, CreateCloudServerInput>({
        label: 'Create cloud server',
        success: (server) =>
            `${server.name} requested; ${server.status === 'running' ? 'it is running' : 'provisioning is in progress'}`,
        mutationFn: (input) => orpcClient.provisioning.createServer(input),
        invalidate: PROVISIONING,
    })
}

export function useDestroyCloudServer() {
    return useMutationToast({
        label: 'Destroy cloud server',
        success: 'Cloud server destroyed',
        mutationFn: (serverId: string) =>
            orpcClient.provisioning.destroyServer({
                serverId,
                confirm: true,
            }),
        invalidate: PROVISIONING,
    })
}

export function useReconcileCloudServers() {
    return useMutationToast({
        label: 'Reconcile cloud servers',
        success: (result: {
            checked: number
            updated: number
            unowned: number
            failures: readonly unknown[]
        }) =>
            `Checked ${String(result.checked)} provider ${result.checked === 1 ? 'server' : 'servers'}, updated ${String(result.updated)}${
                result.unowned === 0
                    ? ''
                    : `; ${String(result.unowned)} not owned by this platform`
            }${
                result.failures.length === 0
                    ? ''
                    : `; ${String(result.failures.length)} account(s) could not be read`
            }`,
        mutationFn: () => orpcClient.provisioning.reconcile({}),
        invalidate: PROVISIONING,
    })
}

/** The screen's readiness summary, kept next to the read it belongs to. */
export type { ProvisioningOverview }
