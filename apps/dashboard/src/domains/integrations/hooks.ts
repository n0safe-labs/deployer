'use client'

import {
    keepPreviousData,
    useMutation,
    useQueryClient,
} from '@tanstack/react-query'

import { notify } from '@deployer/ui/dashboard'

import { orpc } from '@/lib/orpc'
import { useInfiniteQuery, useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/use-mutation-toast'

/**
 * Data hooks for Settings → Integrations.
 *
 * Reads keep the rows on screen while they refetch (`keepPreviousData`), so a
 * retry never falls back to a skeleton. Every write refetches the reads it can change.
 * There is no polling: the delivery log is a durable ledger, read when opened.
 */

const GIT = orpc.integrations.gitProviders.key()
const CHANNELS = orpc.integrations.channels.key()
const DELIVERIES = orpc.integrations.deliveries.key()
const WEBHOOKS = orpc.integrations.webhooks.key()
const PUSH = orpc.integrations.push.key()

/** Writes to a GitHub app also change the app list the webhooks page shows. */
const AFTER_GIT_WRITE = [GIT, WEBHOOKS] as const
/** A channel write changes the list, the webhook channels and what the log can name. */
const AFTER_CHANNEL_WRITE = [CHANNELS, WEBHOOKS, DELIVERIES] as const

// ─── Git providers ──────────────────────────────────────────────────────────

export function useGitProviders() {
    return useQuery({
        ...orpc.integrations.gitProviders.list.queryOptions({ input: {} }),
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
        ...orpc.integrations.gitProviders.get.queryOptions({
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
        ...orpc.integrations.githubAppCheck.queryOptions({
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
        ...orpc.integrations.githubRepos.queryOptions({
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
        ...orpc.integrations.githubBranches.queryOptions({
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
        ...orpc.integrations.githubDetect.queryOptions({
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
    return useMutationToast({
        ...orpc.integrations.githubAppCreate.mutationOptions(),
        label: 'Add GitHub app',
        success: (app) => `GitHub app ${app.name} added`,
        invalidate: AFTER_GIT_WRITE,
    })
}

export function useCreateGithubToken() {
    return useMutationToast({
        ...orpc.integrations.githubTokenCreate.mutationOptions(),
        label: 'Add GitHub token',
        success: (app) => `GitHub token ${app.name} added`,
        invalidate: AFTER_GIT_WRITE,
    })
}

export function useUpdateGithubApp() {
    return useMutationToast({
        ...orpc.integrations.githubAppUpdate.mutationOptions(),
        label: 'Save GitHub app',
        success: (app) => `GitHub app ${app.name} saved`,
        invalidate: AFTER_GIT_WRITE,
    })
}

export function useDeleteGithubApp() {
    return useMutationToast({
        ...orpc.integrations.githubAppDelete.mutationOptions(),
        label: 'Delete GitHub app',
        success: 'GitHub app deleted',
        invalidate: AFTER_GIT_WRITE,
    })
}

/** Step 1 of "Create with GitHub". The page then posts the manifest to GitHub. */
export function useStartGithubManifest() {
    return useMutationToast({
        ...orpc.integrations.githubManifestStart.mutationOptions(),
        label: 'Create GitHub app',
        success: 'Opening GitHub',
    })
}

/** Step 2: GitHub sent the browser back with a code. */
export function useFinishGithubManifest() {
    return useMutationToast({
        ...orpc.integrations.githubManifestFinish.mutationOptions(),
        label: 'Save the GitHub app',
        success: 'GitHub app saved',
        invalidate: AFTER_GIT_WRITE,
    })
}

/** Step 3: the app was installed on GitHub. */
export function useFinishGithubInstall() {
    return useMutationToast({
        ...orpc.integrations.githubInstallFinish.mutationOptions(),
        label: 'Record the installation',
        success: 'GitHub app installed',
        invalidate: AFTER_GIT_WRITE,
    })
}

export function useCreateGitlabAccount() {
    return useMutationToast({
        ...orpc.integrations.gitlabAccountCreate.mutationOptions(),
        label: 'Add GitLab account',
        success: (account) => `GitLab account ${account.name} added`,
        invalidate: [GIT],
    })
}

export function useDeleteGitlabAccount() {
    return useMutationToast({
        ...orpc.integrations.gitlabAccountDelete.mutationOptions(),
        label: 'Delete GitLab account',
        success: 'GitLab account deleted',
        invalidate: [GIT],
    })
}

// ─── Notification channels ──────────────────────────────────────────────────

export function useChannels() {
    return useQuery({
        ...orpc.integrations.channels.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
    })
}

export function useCreateChannel() {
    return useMutationToast({
        ...orpc.integrations.channelCreate.mutationOptions(),
        label: 'Add channel',
        success: (channel) => `Channel ${channel.name} added`,
        invalidate: AFTER_CHANNEL_WRITE,
    })
}

/** The wording is the caller's: the same call saves a form and flips a switch. */
export function useUpdateChannel(copy: { label: string; success: string }) {
    return useMutationToast({
        ...orpc.integrations.channelUpdate.mutationOptions(),
        label: copy.label,
        success: copy.success,
        invalidate: AFTER_CHANNEL_WRITE,
    })
}

export function useDeleteChannel() {
    return useMutationToast({
        ...orpc.integrations.channelDelete.mutationOptions(),
        label: 'Delete channel',
        success: 'Channel deleted',
        invalidate: AFTER_CHANNEL_WRITE,
    })
}

/**
 * A real send. The answer says delivered or why not; a refused delivery is a result, not a
 * failed request, so it is worded here instead of by `useMutationToast`.
 */
export function useTestChannel() {
    const queryClient = useQueryClient()
    return useMutation({
        ...orpc.integrations.channelTest.mutationOptions(),
        onSuccess: (result) => {
            for (const key of AFTER_CHANNEL_WRITE) {
                void queryClient.invalidateQueries({ queryKey: key })
            }
            if (result.delivered) {
                notify.success(
                    'Test delivered',
                    result.statusCode === null
                        ? undefined
                        : `The target answered HTTP ${String(result.statusCode)}.`
                )
            } else {
                notify.failure(
                    'deliver the test',
                    new Error(result.error ?? 'The target did not accept it.')
                )
            }
        },
        onError: (error) => {
            notify.failure('send the test', error)
        },
    })
}

// ─── Delivery log ───────────────────────────────────────────────────────────

/** The log, newest first, paged by the cursor the server hands back. */
export function useDeliveries(filter: { channelId: string }) {
    return useInfiniteQuery({
        ...orpc.integrations.deliveries.infiniteOptions({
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
        ...orpc.integrations.webhooks.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
    })
}

// ─── Push devices ───────────────────────────────────────────────────────────

export function usePushDevices() {
    return useQuery({
        ...orpc.integrations.push.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
    })
}

/** Wording is the caller's: turning on is not the same sentence as removing another device. */
export function usePushSubscribe() {
    return useMutationToast({
        ...orpc.integrations.pushSubscribe.mutationOptions(),
        label: 'Turn on notifications',
        success: 'Notifications are on for this browser',
        invalidate: [PUSH],
    })
}

export function usePushUnsubscribe(copy: { label: string; success: string }) {
    return useMutationToast({
        ...orpc.integrations.pushUnsubscribe.mutationOptions(),
        label: copy.label,
        success: copy.success,
        invalidate: [PUSH],
    })
}

export function usePushTest() {
    return useMutation({
        ...orpc.integrations.pushTest.mutationOptions(),
        onError: (error) => {
            notify.failure('send the test notification', error)
        },
    })
}
