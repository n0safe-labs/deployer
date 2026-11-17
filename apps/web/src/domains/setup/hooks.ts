'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'

import type {
    SetupStreamEvent,
    SetupInitializeInput,
} from '@deployer/contracts-entities'
import { isSetupRunFinished } from '@deployer/ui/components/setup/progress-tasks'

import {
    isDefinedORPCError,
    UNKNOWN_ORPC_ERROR_MESSAGE,
    getErrorMessage,
} from '@/lib/orpc/typed-errors'

import { readSetupClaim, setupClaimContext } from './claim'
import { saveSetupDraft } from './draft'
import { setupEndpoints } from './endpoints'

// ─── Query keys ───────────────────────────────────────────────────────────────

const setupKeys = {
    all: ['setup'] as const,
    state: () => [...setupKeys.all, 'state'] as const,
    nodeStatus: () => [...setupKeys.all, 'nodeStatus'] as const,
    preflight: () => [...setupKeys.all, 'preflight'] as const,
}

// ─── Query hooks ──────────────────────────────────────────────────────────────

/**
 * Current setup state (SetupStateSnapshot).
 * Used by the middleware to redirect to /setup when `needsSetup` is true,
 * and by the wizard page to render the correct step.
 */
export function useSetupState(options?: { enabled?: boolean }) {
    return useQuery({
        queryKey: setupKeys.state(),
        queryFn: () =>
            setupEndpoints.getState.call(
                {},
                {
                    context: { cookie: document.cookie },
                }
            ),
        enabled: options?.enabled ?? true,
        staleTime: 15_000,
        gcTime: 60_000,
    })
}

/**
 * Node status — network identity, configuredAt, etc.
 */
export function useNodeStatus(options?: { enabled?: boolean }) {
    return useQuery({
        queryKey: setupKeys.nodeStatus(),
        queryFn: () =>
            setupEndpoints.getNodeStatus.call(
                {},
                {
                    context: { cookie: document.cookie },
                }
            ),
        enabled: options?.enabled ?? true,
        staleTime: 30_000,
        gcTime: 120_000,
    })
}

// ─── Pre-flight probes ────────────────────────────────────────────────────────

/**
 * The welcome screen's preflight list (Docker, ports, WireGuard, RAM/disk,
 * already-installed).
 *
 * Read-only, so `ready: false` is data for the screen, not an error state. The
 * claim token travels in the header because the setup surface needs proof the
 * caller opened the installer's URL — and it is read at call time so a token
 * adopted from `?claim=` on this page is already in `sessionStorage`.
 */
export function useSetupPreflight(options?: {
    claim?: string | null
    enabled?: boolean
}) {
    const claim = options?.claim ?? undefined
    return useQuery({
        queryKey: [...setupKeys.preflight(), claim ?? 'stored'],
        queryFn: () =>
            setupEndpoints.getPreflight.call(
                {},
                {
                    context: setupClaimContext(claim ?? readSetupClaim()),
                }
            ),
        enabled: options?.enabled ?? true,
        staleTime: 15_000,
        gcTime: 60_000,
    })
}

/**
 * Test a PostgreSQL connection URL — instant feedback, no side effects.
 * The contract wraps the result in `{ status: 201, body: ... }`, so unwrap `.body`.
 */
export function useProbeDatabase() {
    return useMutation({
        mutationFn: async (databaseUrl: string) => {
            const res = await setupEndpoints.probeDatabase.call(
                { databaseUrl },
                { context: setupClaimContext(readSetupClaim()) }
            )
            return res.body
        },
    })
}

// ─── Trigger initialization ──────────────────────────────────────────────────

/**
 * Start the initialization process in the background.
 * Returns `{ accepted: boolean }` immediately. Live progress can be consumed
 * via `useInitializeStream()`.
 *
 * `triggerInitialize` is a simple POST mutation that fires the initialization
 * on the server. Unlike the old `initialize` endpoint, it does NOT return
 * the event stream — that's handled separately by `useInitializeStream`.
 *
 * On successful trigger, invalidate setup state queries so the wizard
 * reflects the new status.
 */
export function useTriggerInitialize() {
    const queryClient = useQueryClient()

    return useMutation({
        mutationFn: (input: SetupInitializeInput) => {
            // Non-secret draft first: a refused trigger (403 claim, 409 already
            // configured) must not cost the operator the form they just filled.
            saveSetupDraft(input)
            return setupEndpoints.triggerInitialize.call(input, {
                context: setupClaimContext(readSetupClaim()),
            })
        },
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: setupKeys.state() })
            void queryClient.invalidateQueries({
                queryKey: setupKeys.nodeStatus(),
            })
        },
        onError: (error: Error) => {
            toast.error(
                isDefinedORPCError(error)
                    ? getErrorMessage(error, 'Setup trigger failed')
                    : UNKNOWN_ORPC_ERROR_MESSAGE
            )
        },
    })
}

// ─── Stream initialization events (SSE) ──────────────────────────────────────

/**
 * Subscribe to the initialization event stream via TanStack Query's
 * `experimental_streamedObservableOptions`.
 *
 * The observable endpoint replays past events for late subscribers,
 * so this hook works seamlessly across page reloads / reconnections.
 *
 * @param options.enabled - Enable the query (e.g. only after trigger)
 */
export function useInitializeStream(options?: { enabled?: boolean }) {
    const query = useQuery({
        ...setupEndpoints.getInitializeStream.experimental_streamedObservableOptions(
            {
                input: undefined,
                enabled: options?.enabled ?? false,
                refetchInterval: false,
                // ── A CUT CONNECTION MUST REJECT, NOT SILENTLY SUCCEED ─────────────────
                // The handover REPLACES the ingress (setup's bootstrap Traefik releases the
                // entry port, the swarm-managed one binds it), which tears this SSE down.
                // That ends with a CLEAN `complete()`, so without this the query was marked
                // successful, nothing retried, and no request appeared in the network tab.
                //
                // Declaring "the stream is only finished at a terminal event" is what makes
                // the collector reject an incomplete stream — so the `retry` below fires and
                // `queryFn` issues a genuinely new request against whatever now serves this
                // origin. Reconnecting the SAME origin is correct: the handover's last act
                // points this hostname at the API, so the address is unchanged.
                //
                // The step list is PRESERVED across reconnects, so the operator keeps the
                // progress they already had instead of an empty view.
                isComplete: isSetupRunFinished,
                // Short, and now SAFE to be short: the server sends a heartbeat every 3s,
                // so a healthy stream always delivers bytes inside this window even while
                // a step waits on something slow. Only a DEAD socket is silent this long.
                inactivityTimeoutMs: 10_000,
            }
        ),
        staleTime: Infinity,
        gcTime: 0, // don't persist stream data across navigations
        retry: (failureCount) => failureCount < 30,
        retryDelay: (attempt: number) => Math.min(1_500 * (attempt + 1), 5_000),
    })
    return {
        data: query.data,
        error: query.error,
        // A failed attempt being retried, with no terminal error yet — what the
        // handover looks like from here (the ingress is replaced under the stream).
        reconnecting: query.failureCount > 0 && query.error === null,
    }
}

/**
 * Do the API and the dashboard REALLY answer through the cluster ingress?
 *
 * Streamed while enabled: the server re-evaluates every 2 s and pushes ONLY when
 * the verdict changes, which is the same cadence the wizard used to poll at —
 * without a 2 s request per tab. A failed evaluation is dropped server-side and
 * retried, so the wizard stays on "still waiting" rather than on a stale answer.
 */
export function usePostSetupVerification(options?: { enabled?: boolean }) {
    return useQuery(
        setupEndpoints.getPostSetupVerificationStream.experimental_liveObservableOptions(
            {
                enabled: options?.enabled ?? false,
            }
        )
    )
}

/**
 * Check if initialization is currently in progress by inspecting the
 * stream data — if the last event is not `completed` or `error`,
 * initialization is still running (or pending).
 */
export function isInitializing(
    events: SetupStreamEvent[] | undefined
): boolean {
    if (!events || events.length === 0) return false
    const last = events.at(-1)
    if (!last) return false
    return last.type !== 'completed' && last.type !== 'error'
}
