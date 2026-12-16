'use client'

import {
    keepPreviousData,
    useMutation,
    useQueryClient,
} from '@tanstack/react-query'

import { notify } from '@deployer/ui/dashboard'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useInfiniteQuery, useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { integrationsEndpoints } from './endpoints'
import { integrationsInvalidations } from './invalidations'

/**
 * Data hooks for Settings → Integrations.
 *
 * Reads keep the rows on screen while they refetch (`keepPreviousData`), so a
 * retry never falls back to a skeleton. Every write refetches the reads it can change.
 * There is no polling: the delivery log is a durable ledger, read when opened.
 */

// ─── Git providers ──────────────────────────────────────────────────────────

export function useGitProviders() {
    return useQuery({
        ...integrationsEndpoints.gitProvidersList.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
    })
}

/**
 * One provider by id, with a real 404 for a deleted/unknown id and
 * `notChecked`/`denied` when a source did not answer. The detail page never
 * scans the list to decide whether the entity exists.
 */
export function useGitProvider(id: string) {
    return useQuery({
        ...integrationsEndpoints.gitProvidersGet.queryOptions({
            input: { params: { id } },
        }),
        enabled: id !== '',
    })
}

/**
 * What one GitHub app can reach, asked of GitHub only when `enabled`.
 *
 * It is a round trip to GitHub per app, so the list never runs it by itself: an app is
 * "not checked" until the person asks.
 */
export function useGithubAppCheck(id: string, enabled: boolean) {
    return useQuery({
        ...integrationsEndpoints.githubAppCheck.queryOptions({
            input: { params: { id } },
        }),
        enabled,
        staleTime: 60_000,
        retry: false,
    })
}

/**
 * Every repository one GitHub app can read, for the create-service source picker.
 *
 * The app is chosen first; this asks only then, and keeps the answer for a minute so
 * moving between the source and build sections does not repeat the round trip.
 */
export function useGithubRepos(id: string | null, enabled: boolean) {
    return useQuery({
        ...integrationsEndpoints.githubRepos.queryOptions({
            input: { params: { id: id ?? '' } },
        }),
        enabled: enabled && id !== null && id !== '',
        staleTime: 60_000,
        retry: false,
    })
}

/** The branches of one repository, for the branch picker. */
export function useGithubBranches(
    id: string | null,
    owner: string,
    repo: string,
    enabled: boolean
) {
    return useQuery({
        ...integrationsEndpoints.githubBranches.queryOptions({
            input: {
                params: { id: id ?? '', owner, repo },
            },
        }),
        enabled:
            enabled && id !== null && id !== '' && owner !== '' && repo !== '',
        staleTime: 60_000,
        retry: false,
    })
}

/**
 * The repository's build/runner hints. It runs only when asked (the Detect button),
 * because it reads the repository through GitHub and is the slow part of the form.
 */
export function useGithubDetect(
    id: string | null,
    owner: string,
    repo: string,
    options: { ref?: string; composeFile?: string } = {}
) {
    return useQuery({
        ...integrationsEndpoints.githubDetect.queryOptions({
            input: {
                params: { id: id ?? '', owner, repo },
                query: {
                    ...(options.ref === undefined || options.ref === ''
                        ? {}
                        : { ref: options.ref }),
                    ...(options.composeFile === undefined ||
                    options.composeFile === ''
                        ? {}
                        : { composeFile: options.composeFile }),
                },
            },
        }),
        enabled: false,
        staleTime: 0,
        retry: false,
    })
}

export function useCreateGithubApp() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        integrationsEndpoints,
        integrationsInvalidations,
        queryClient
    )
    return useMutationToast({
        ...integrationsEndpoints.githubAppCreate.mutationOptions(),
        label: 'Add GitHub app',
        success: (app) => `GitHub app ${app.name} added`,
        onSuccess: enhanced.githubAppCreate.withInvalidationOnSuccess(),
    })
}

export function useCreateGithubToken() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        integrationsEndpoints,
        integrationsInvalidations,
        queryClient
    )
    return useMutationToast({
        ...integrationsEndpoints.githubTokenCreate.mutationOptions(),
        label: 'Add GitHub token',
        success: (app) => `GitHub token ${app.name} added`,
        onSuccess: enhanced.githubTokenCreate.withInvalidationOnSuccess(),
    })
}

export function useUpdateGithubApp() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        integrationsEndpoints,
        integrationsInvalidations,
        queryClient
    )
    return useMutationToast({
        ...integrationsEndpoints.githubAppUpdate.mutationOptions(),
        label: 'Save GitHub app',
        success: (app) => `GitHub app ${app.name} saved`,
        onSuccess: enhanced.githubAppUpdate.withInvalidationOnSuccess(),
    })
}

export function useDeleteGithubApp() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        integrationsEndpoints,
        integrationsInvalidations,
        queryClient
    )
    return useMutationToast({
        ...integrationsEndpoints.githubAppDelete.mutationOptions(),
        label: 'Delete GitHub app',
        success: 'GitHub app deleted',
        onSuccess: enhanced.githubAppDelete.withInvalidationOnSuccess(),
    })
}

/** Step 1 of "Create with GitHub". The page then posts the manifest to GitHub. */
export function useStartGithubManifest() {
    return useMutationToast({
        ...integrationsEndpoints.githubManifestStart.mutationOptions(),
        label: 'Create GitHub app',
        success: 'Opening GitHub',
    })
}

/** Step 2: GitHub sent the browser back with a code. */
export function useFinishGithubManifest() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        integrationsEndpoints,
        integrationsInvalidations,
        queryClient
    )
    return useMutationToast({
        ...integrationsEndpoints.githubManifestFinish.mutationOptions(),
        label: 'Save the GitHub app',
        success: 'GitHub app saved',
        onSuccess: enhanced.githubManifestFinish.withInvalidationOnSuccess(),
    })
}

/** Step 3: the app was installed on GitHub. */
export function useFinishGithubInstall() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        integrationsEndpoints,
        integrationsInvalidations,
        queryClient
    )
    return useMutationToast({
        ...integrationsEndpoints.githubInstallFinish.mutationOptions(),
        label: 'Record the installation',
        success: 'GitHub app installed',
        onSuccess: enhanced.githubInstallFinish.withInvalidationOnSuccess(),
    })
}

export function useCreateGitlabAccount() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        integrationsEndpoints,
        integrationsInvalidations,
        queryClient
    )
    return useMutationToast({
        ...integrationsEndpoints.gitlabAccountCreate.mutationOptions(),
        label: 'Add GitLab account',
        success: (account) => `GitLab account ${account.name} added`,
        onSuccess: enhanced.gitlabAccountCreate.withInvalidationOnSuccess(),
    })
}

export function useDeleteGitlabAccount() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        integrationsEndpoints,
        integrationsInvalidations,
        queryClient
    )
    return useMutationToast({
        ...integrationsEndpoints.gitlabAccountDelete.mutationOptions(),
        label: 'Delete GitLab account',
        success: 'GitLab account deleted',
        onSuccess: enhanced.gitlabAccountDelete.withInvalidationOnSuccess(),
    })
}

export function useCreateGiteaAccount() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        integrationsEndpoints,
        integrationsInvalidations,
        queryClient
    )
    return useMutationToast({
        ...integrationsEndpoints.giteaAccountCreate.mutationOptions(),
        label: 'Add Gitea account',
        success: (account) => `Gitea account ${account.name} added`,
        onSuccess: enhanced.giteaAccountCreate.withInvalidationOnSuccess(),
    })
}

export function useUpdateGiteaAccount() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        integrationsEndpoints,
        integrationsInvalidations,
        queryClient
    )
    return useMutationToast({
        ...integrationsEndpoints.giteaAccountUpdate.mutationOptions(),
        label: 'Save Gitea account',
        success: (account) => `Gitea account ${account.name} saved`,
        onSuccess: enhanced.giteaAccountUpdate.withInvalidationOnSuccess(),
    })
}

export function useDeleteGiteaAccount() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        integrationsEndpoints,
        integrationsInvalidations,
        queryClient
    )
    return useMutationToast({
        ...integrationsEndpoints.giteaAccountDelete.mutationOptions(),
        label: 'Delete Gitea account',
        success: 'Gitea account deleted',
        onSuccess: enhanced.giteaAccountDelete.withInvalidationOnSuccess(),
    })
}

export function useCreateBitbucketAccount() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        integrationsEndpoints,
        integrationsInvalidations,
        queryClient
    )
    return useMutationToast({
        ...integrationsEndpoints.bitbucketAccountCreate.mutationOptions(),
        label: 'Add Bitbucket account',
        success: (account) => `Bitbucket account ${account.name} added`,
        onSuccess: enhanced.bitbucketAccountCreate.withInvalidationOnSuccess(),
    })
}

export function useUpdateBitbucketAccount() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        integrationsEndpoints,
        integrationsInvalidations,
        queryClient
    )
    return useMutationToast({
        ...integrationsEndpoints.bitbucketAccountUpdate.mutationOptions(),
        label: 'Save Bitbucket account',
        success: (account) => `Bitbucket account ${account.name} saved`,
        onSuccess: enhanced.bitbucketAccountUpdate.withInvalidationOnSuccess(),
    })
}

export function useDeleteBitbucketAccount() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        integrationsEndpoints,
        integrationsInvalidations,
        queryClient
    )
    return useMutationToast({
        ...integrationsEndpoints.bitbucketAccountDelete.mutationOptions(),
        label: 'Delete Bitbucket account',
        success: 'Bitbucket account deleted',
        onSuccess: enhanced.bitbucketAccountDelete.withInvalidationOnSuccess(),
    })
}

// ─── Notification channels ──────────────────────────────────────────────────

export function useChannels() {
    return useQuery({
        ...integrationsEndpoints.channels.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
    })
}

export function useCreateChannel() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        integrationsEndpoints,
        integrationsInvalidations,
        queryClient
    )
    return useMutationToast({
        ...integrationsEndpoints.channelCreate.mutationOptions(),
        label: 'Add channel',
        success: (channel) => `Channel ${channel.name} added`,
        onSuccess: enhanced.channelCreate.withInvalidationOnSuccess(),
    })
}

/** The wording is the caller's: the same call saves a form and flips a switch. */
export function useUpdateChannel(copy: { label: string; success: string }) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        integrationsEndpoints,
        integrationsInvalidations,
        queryClient
    )
    return useMutationToast({
        ...integrationsEndpoints.channelUpdate.mutationOptions(),
        label: copy.label,
        success: copy.success,
        onSuccess: enhanced.channelUpdate.withInvalidationOnSuccess(),
    })
}

export function useDeleteChannel() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        integrationsEndpoints,
        integrationsInvalidations,
        queryClient
    )
    return useMutationToast({
        ...integrationsEndpoints.channelDelete.mutationOptions(),
        label: 'Delete channel',
        success: 'Channel deleted',
        onSuccess: enhanced.channelDelete.withInvalidationOnSuccess(),
    })
}

/**
 * A real send. The answer says delivered or why not; a refused delivery is a result, not a
 * failed request, so it is worded here instead of by `useMutationToast`.
 */
export function useTestChannel() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        integrationsEndpoints,
        integrationsInvalidations,
        queryClient
    )
    return useMutation({
        ...integrationsEndpoints.channelTest.mutationOptions(),
        onSuccess: enhanced.channelTest.withInvalidationOnSuccess((result) => {
            const testResult = result as {
                delivered: boolean
                statusCode: number | null
                error?: string | null
            }
            if (testResult.delivered) {
                notify.success(
                    'Test delivered',
                    testResult.statusCode === null
                        ? undefined
                        : `The target answered HTTP ${String(testResult.statusCode)}.`
                )
            } else {
                notify.failure(
                    'deliver the test',
                    new Error(
                        testResult.error ?? 'The target did not accept it.'
                    )
                )
            }
        }),
        onError: (error) => {
            notify.failure('send the test', error)
        },
    })
}

// ─── Delivery log ───────────────────────────────────────────────────────────

/** The log, newest first, paged by the cursor the server hands back. */
export function useDeliveries(filter: { channelId: string }) {
    return useInfiniteQuery({
        ...integrationsEndpoints.deliveries.infiniteOptions({
            input: (cursor: string | undefined) => ({
                ...(filter.channelId === ''
                    ? {}
                    : { channelId: filter.channelId }),
                ...(cursor === undefined ? {} : { cursor }),
            }),
            initialPageParam: undefined as string | undefined,
            getNextPageParam: (last) => last.nextCursor ?? undefined,
        }),
        placeholderData: keepPreviousData,
    })
}

// ─── Webhooks ───────────────────────────────────────────────────────────────

export function useWebhooks() {
    return useQuery({
        ...integrationsEndpoints.webhooks.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
    })
}

// ─── Push devices ───────────────────────────────────────────────────────────

export function usePushDevices() {
    return useQuery({
        ...integrationsEndpoints.push.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
    })
}

/** Wording is the caller's: turning on is not the same sentence as removing another device. */
export function usePushSubscribe() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        integrationsEndpoints,
        integrationsInvalidations,
        queryClient
    )
    return useMutationToast({
        ...integrationsEndpoints.pushSubscribe.mutationOptions(),
        label: 'Turn on notifications',
        success: 'Notifications are on for this browser',
        onSuccess: enhanced.pushSubscribe.withInvalidationOnSuccess(),
    })
}

export function usePushUnsubscribe(copy: { label: string; success: string }) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        integrationsEndpoints,
        integrationsInvalidations,
        queryClient
    )
    return useMutationToast({
        ...integrationsEndpoints.pushUnsubscribe.mutationOptions(),
        label: copy.label,
        success: copy.success,
        onSuccess: enhanced.pushUnsubscribe.withInvalidationOnSuccess(),
    })
}

export function usePushTest() {
    return useMutation({
        ...integrationsEndpoints.pushTest.mutationOptions(),
        onError: (error) => {
            notify.failure('send the test notification', error)
        },
    })
}
