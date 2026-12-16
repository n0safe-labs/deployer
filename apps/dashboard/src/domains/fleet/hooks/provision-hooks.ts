'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import type { ProvisioningOverview } from '@deployer/bff-contracts'
import type {
    AdoptCloudServerInput,
    CloudAccountView,
    CloudServerView,
    CreateCloudAccountInput,
    CreateCloudServerInput,
    UpdateCloudAccountInput,
} from '@deployer/bff-contracts'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { fleetEndpoints } from '../endpoints'
import { fleetInvalidations } from '../invalidations'

/** The one read the Provision page renders: accounts, servers and join readiness. */
export function useProvisioningOverview() {
    return useQuery({
        ...fleetEndpoints.provisioningOverview.queryOptions(),
        placeholderData: keepPreviousData,
    })
}

/** Regions, sizes and images for one account. Kept out of the overview because it is a live provider read. */
export function useProvisioningOptions(
    accountId: string | null,
    region: string | undefined
) {
    return useQuery({
        ...fleetEndpoints.provisioningOptions.queryOptions({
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
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        fleetEndpoints,
        fleetInvalidations,
        queryClient
    )
    return useMutationToast<CloudAccountView, Error, CreateCloudAccountInput>({
        label: 'Add cloud account',
        success: (account) => `${account.label} added`,
        mutationFn: (input) =>
            fleetEndpoints.provisioningCreateAccount.call(input),
        onSuccess:
            enhanced.provisioningCreateAccount.withInvalidationOnSuccess(),
    })
}

export function useUpdateCloudAccount() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        fleetEndpoints,
        fleetInvalidations,
        queryClient
    )
    return useMutationToast<
        CloudAccountView,
        Error,
        UpdateCloudAccountInput & { id: string }
    >({
        label: 'Save cloud account',
        success: (account) => `${account.label} saved`,
        mutationFn: (input) =>
            fleetEndpoints.provisioningUpdateAccount.call(input),
        onSuccess:
            enhanced.provisioningUpdateAccount.withInvalidationOnSuccess(),
    })
}

export function useDeleteCloudAccount() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        fleetEndpoints,
        fleetInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Delete cloud account',
        success: 'Cloud account deleted',
        mutationFn: (id: string) =>
            fleetEndpoints.provisioningDeleteAccount.call({ id }),
        onSuccess:
            enhanced.provisioningDeleteAccount.withInvalidationOnSuccess(),
    })
}

export function useValidateCloudAccount() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        fleetEndpoints,
        fleetInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Test cloud account',
        success: (result) =>
            result.valid
                ? 'The provider accepted the token'
                : (result.detail ?? 'The provider refused the token'),
        mutationFn: (id: string) =>
            fleetEndpoints.provisioningValidateAccount.call({ id }),
        onSuccess:
            enhanced.provisioningValidateAccount.withInvalidationOnSuccess(),
    })
}

/** Persisted validation timeline for one cloud account, newest first. */
export function useAccountValidations(accountId: string | null) {
    return useQuery({
        ...fleetEndpoints.provisioningAccountValidations.queryOptions({
            input: {
                query: {
                    accountId: accountId ?? '',
                    limit: 25,
                },
            },
        }),
        enabled: accountId !== null && accountId !== '',
        placeholderData: keepPreviousData,
    })
}

export function useAdoptCloudServer() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        fleetEndpoints,
        fleetInvalidations,
        queryClient
    )
    return useMutationToast<CloudServerView, Error, AdoptCloudServerInput>({
        label: 'Adopt cloud server',
        success: (server) =>
            `${server.name} adopted with ownership proof ${server.providerServerId ?? ''}`.trim(),
        mutationFn: (input) =>
            fleetEndpoints.provisioningAdoptServer.call(input),
        onSuccess: enhanced.provisioningAdoptServer.withInvalidationOnSuccess(),
    })
}

export function useCreateCloudServer() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        fleetEndpoints,
        fleetInvalidations,
        queryClient
    )
    return useMutationToast<CloudServerView, Error, CreateCloudServerInput>({
        label: 'Create cloud server',
        success: (server) =>
            `${server.name} requested; ${server.status === 'running' ? 'it is running' : 'provisioning is in progress'}`,
        mutationFn: (input) =>
            fleetEndpoints.provisioningCreateServer.call(input),
        onSuccess:
            enhanced.provisioningCreateServer.withInvalidationOnSuccess(),
    })
}

export function useDestroyCloudServer() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        fleetEndpoints,
        fleetInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Destroy cloud server',
        success: 'Cloud server destroyed',
        mutationFn: (serverId: string) =>
            fleetEndpoints.provisioningDestroyServer.call({
                serverId,
                confirm: true,
            }),
        onSuccess:
            enhanced.provisioningDestroyServer.withInvalidationOnSuccess(),
    })
}

export function useReconcileCloudServers() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        fleetEndpoints,
        fleetInvalidations,
        queryClient
    )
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
        mutationFn: () => fleetEndpoints.provisioningReconcile.call({}),
        onSuccess: enhanced.provisioningReconcile.withInvalidationOnSuccess(),
    })
}

/** The screen's readiness summary, kept next to the read it belongs to. */
export type { ProvisioningOverview }
