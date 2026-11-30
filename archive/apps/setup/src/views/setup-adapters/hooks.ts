'use client'

/**
 * The setup data hooks for the API-served wizard.
 *
 * The UI itself is shared (`@deployer/ui/components/setup`); only the transport is
 * app-specific. The API serves the page AND the ORPC endpoints on one origin,
 * so these differ from the web app's hooks only in the client they use.
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import type {
    SetupInitializeInput,
    SetupMeshJoinInput,
    SetupMeshJoinResult,
    SetupMeshTokenInput,
    SetupMeshTokenResult,
    SetupStreamEvent,
} from '@deployer/contracts-entities'
import { isSetupRunFinished } from '@deployer/ui/components/setup/progress-tasks'

import { saveSetupDraft } from '@/views/lib/draft'
import { setupEndpoints } from '@/views/setup-adapters/endpoints'

const setupKeys = {
    all: ['setup'] as const,
    state: () => [...setupKeys.all, 'state'] as const,
    nodeStatus: () => [...setupKeys.all, 'nodeStatus'] as const,
    preflight: () => [...setupKeys.all, 'preflight'] as const,
    mesh: () => [...setupKeys.all, 'mesh'] as const,
    destination: () => [...setupKeys.all, 'destination'] as const,
}

/** Current setup state (drives step selection + recovery adoption). */
export function useSetupState(options?: { enabled?: boolean }) {
    return useQuery({
        queryKey: setupKeys.state(),
        queryFn: () => setupEndpoints.getState.call({}),
        enabled: options?.enabled ?? true,
        staleTime: 15_000,
        gcTime: 60_000,
        // A second tab (or another operator) can finish the install at any time.
        // Poll until it is complete so this page notices, instead of offering a
        // wizard over a node that is already configured.
        refetchInterval: (query) =>
            query.state.data?.state === 'completed' ? false : 5_000,
    })
}

/** Node status — network identity, configuredAt, etc. */
export function useNodeStatus(options?: { enabled?: boolean }) {
    return useQuery({
        queryKey: setupKeys.nodeStatus(),
        queryFn: () => setupEndpoints.getNodeStatus.call({}),
        enabled: options?.enabled ?? true,
        staleTime: 30_000,
        gcTime: 120_000,
    })
}

/**
 * The welcome screen's preflight list.
 *
 * Read-only: `ready: false` is data for the screen, not an error state. The
 * claim token travels in the link plugin's header (`views/lib/claim.ts`), so the
 * request carries it without every caller having to remember.
 */
export function useSetupPreflight() {
    return useQuery({
        queryKey: setupKeys.preflight(),
        queryFn: () => setupEndpoints.getPreflight.call({}),
        staleTime: 15_000,
        gcTime: 60_000,
    })
}

/**
 * This node's mesh state, read from its agent over the node door.
 *
 * ON DEMAND ONLY (the result exposes `refetch`), never polled: the mesh changes
 * when an operator joins or starts an agent, not continuously.
 */
export function useMeshStatus(options?: { enabled?: boolean }) {
    return useQuery({
        queryKey: setupKeys.mesh(),
        queryFn: () => setupEndpoints.getMeshStatus.call({}),
        enabled: options?.enabled ?? true,
        staleTime: 0,
        gcTime: 30_000,
        retry: false,
    })
}

/** Redeem an invite token. A refusal comes back as `joined: false` with a reason. */
export async function joinMesh(
    input: SetupMeshJoinInput
): Promise<SetupMeshJoinResult> {
    const response = await setupEndpoints.joinMesh.call(input)
    return response.body
}

/** Issue a one-time invite for another node. */
export async function issueMeshToken(
    input: SetupMeshTokenInput
): Promise<SetupMeshTokenResult> {
    const response = await setupEndpoints.issueMeshToken.call(input)
    return response.body
}

/** Test a PostgreSQL URL — instant feedback, no side effects. */
export function useProbeDatabase() {
    return useMutation({
        mutationFn: async (databaseUrl: string) => {
            const res = await setupEndpoints.probeDatabase.call({ databaseUrl })
            return res.body
        },
    })
}

/** Start provisioning in the background (progress arrives on the stream). */
export function useTriggerInitialize() {
    const queryClient = useQueryClient()

    return useMutation({
        mutationFn: (input: SetupInitializeInput) => {
            // Non-secret draft FIRST, before the request can fail: an operator
            // whose trigger was refused (403 claim, 409 configured) reloads into
            // the same answers instead of retyping them.
            saveSetupDraft(input)
            return setupEndpoints.triggerInitialize.call(input)
        },
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: setupKeys.state() })
            void queryClient.invalidateQueries({
                queryKey: setupKeys.nodeStatus(),
            })
        },
        // No toast here: the setup flow turns a refusal into the right screen
        // (already complete, already running) or an inline notice, in context.
        onError: () => undefined,
    })
}

/**
 * Subscribe to the provisioning event stream (SSE).
 *
 * The observable endpoint replays past events for late subscribers, so a reload
 * mid-provision still shows the full progress rather than an empty view.
 *
 * ── WHY THE STREAM DROPS, AND WHY RETRYING THE SAME URL IS RIGHT ────────────
 * The ingress is REPLACED during the handover: setup's bootstrap Traefik
 * releases the entry port and the swarm-managed one binds it. The browser's SSE
 * connection is open across that swap, so it is torn down — and without a
 * reconnect the operator's timeline stops mid-pipeline.
 *
 * The SAME origin is the correct target rather than a convenient one: the page's
 * origin is `setup.<host>`, and the handover's last act points that hostname at
 * the API. So the URL that answers before the swap answers after it — the
 * router's backend changes, the address does not. No endpoint discovery needed.
 *
 * ── `isComplete`, NOT JUST `retry` ──────────────────────────────────────────
 * A torn-down SSE ends with a CLEAN `complete()`, which is indistinguishable
 * from "the work finished" unless something says otherwise. With only a `retry`
 * configured, the query was marked successful, nothing retried, and the network
 * tab showed no request — because none was made. The operator saw the steps
 * blank out with no explanation.
 *
 * `isComplete` is what tells the collector that a clean end WITHOUT a terminal
 * event is a failure, so it rejects, TanStack's `retry` fires, and `queryFn`
 * runs again — issuing a genuinely new request against whatever now serves this
 * origin.
 *
 * The step list is PRESERVED across those reconnects (the collector accumulates
 * onto the cached values), so the operator keeps seeing the progress they
 * already had instead of an empty "Starting setup…" view.
 */
const STREAM_RETRY_INTERVAL_MS = 1_500
/**
 * Bounded so a genuinely dead stream eventually reports rather than retrying
 * forever. Long enough to cover the ingress swap on a warm node, which is a port
 * release plus a service scheduling round trip — setup itself waits up to 90s
 * for that, so the client must not give up first.
 */
const STREAM_MAX_RETRIES = 30

/**
 * How long the stream may go SILENT before the connection is treated as dead.
 *
 * Short, and it is now SAFE to be short: the server emits a heartbeat every 3s
 * (see `heartbeat` in the setup event contract), so a healthy stream always
 * delivers bytes well inside this window even while a step WAITS on something
 * slow.
 *
 * That heartbeat is what makes the two requirements compatible. Without it the
 * pipeline legitimately went quiet for tens of seconds (14.1s observed while
 * Postgres was scheduled; up to 90s for the ingress swap), so a short window
 * aborted healthy runs and a long one left a genuinely dropped connection
 * unnoticed for minutes. With a ping, only a DEAD socket is silent this long.
 */
const STREAM_INACTIVITY_TIMEOUT_MS = 10_000

export function useInitializeStream(options?: { enabled?: boolean }): {
    data?: SetupStreamEvent[] | undefined
    error: unknown
    reconnecting: boolean
} {
    const query = useQuery({
        ...setupEndpoints.getInitializeStream.experimental_streamedObservableOptions(
            {
                input: undefined,
                enabled: options?.enabled ?? false,
                refetchInterval: false,
                // See the hook note: this is what turns a cut connection into a
                // RETRYABLE failure rather than a silent success.
                isComplete: isSetupRunFinished,
                // Short window, so a half-open socket is abandoned in seconds instead of
                // leaving a `pending` request the operator watches indefinitely.
                inactivityTimeoutMs: STREAM_INACTIVITY_TIMEOUT_MS,
            }
        ),
        staleTime: Infinity,
        gcTime: 0,
        // Now reachable, because `isComplete` rejects an incomplete stream.
        retry: (failureCount) => failureCount < STREAM_MAX_RETRIES,
        retryDelay: (attempt) =>
            Math.min(STREAM_RETRY_INTERVAL_MS * (attempt + 1), 5_000),
    })
    return {
        data: query.data,
        error: query.error,
        // A failed attempt that is being retried, with no terminal error yet. This is
        // what the handover looks like from here: the ingress is replaced under the
        // connection. Surfaced so the wizard says so instead of freezing silently.
        reconnecting: query.failureCount > 0 && query.error === null,
    }
}

/**
 * Where a completed setup sends the operator, as decided by the SERVER.
 *
 * Fetched rather than derived from `window.location` because the answer depends
 * on a flag only the API can read (is a dashboard running?). Deriving it client-
 * side sent operators to a `web.<host>` with no router on an "API only" install.
 *
 * Disabled until the stream reports completion, so a fresh wizard does not ask
 * before there is anything to ask about.
 */
export function usePostSetupDestination(options?: { enabled?: boolean }) {
    return useQuery({
        queryKey: setupKeys.destination(),
        queryFn: () => setupEndpoints.getPostSetupDestination.call({}),
        enabled: options?.enabled ?? true,
        staleTime: Infinity,
        gcTime: 60_000,
    })
}

/**
 * Do the API and the dashboard REALLY answer through the cluster ingress?
 *
 * Polled while enabled, because the answer changes by itself during the ingress
 * swap. NOT retried by TanStack (`retry: false`): a failed call is itself part of
 * the answer — the API is legitimately unreachable for a moment mid-swap — and the
 * wizard shows it as "still waiting" while the next poll tries again. The old
 * result is dropped on error (`placeholderData` is off) so a stale "all good"
 * can never outlive the platform going away.
 */
export function usePostSetupVerification(options?: { enabled?: boolean }) {
    return useQuery({
        queryKey: [...setupKeys.all, 'verification'] as const,
        queryFn: async () =>
            await setupEndpoints.getPostSetupVerification.call({}),
        enabled: options?.enabled ?? false,
        refetchInterval: 2_000,
        retry: false,
        staleTime: 0,
        gcTime: 0,
    })
}

/** Run a failed handover again. */
export async function retryHandover(): Promise<{ accepted: boolean }> {
    const response = await setupEndpoints.retryHandover.call({})
    return response.body
}
