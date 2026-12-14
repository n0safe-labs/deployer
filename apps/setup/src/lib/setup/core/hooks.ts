import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import type {
    SetupHintId,
    SetupInitializeInput,
    SetupMeshJoinInput,
    SetupMeshTokenInput,
} from '@deployer/contracts-entities'

import { saveSetupDraft } from '../draft/draft'
import { setupClient } from './orpc'
import { parsePhase, type PhaseSnapshot } from '../surface/surface'

/**
 * The wizard's data hooks. Every query key starts with `setup`, so one invalidation refreshes the
 * whole page (`queryClient.invalidateQueries({ queryKey: ['setup'] })`).
 *
 * The result shapes follow the contract: a `list` procedure answers with its data, a `create`
 * procedure with `{ status, headers, body }`.
 */
export const setupKeys = {
    all: ['setup'] as const,
    state: () => [...setupKeys.all, 'state'] as const,
    nodeStatus: () => [...setupKeys.all, 'nodeStatus'] as const,
    preflight: () => [...setupKeys.all, 'preflight'] as const,
    mesh: () => [...setupKeys.all, 'mesh'] as const,
    phase: () => [...setupKeys.all, 'phase'] as const,
    destination: () => [...setupKeys.all, 'destination'] as const,
    verification: () => [...setupKeys.all, 'verification'] as const,
    hints: () => [...setupKeys.all, 'hints'] as const,
}

/** Whether a node has finished setup, from the saved state. */
export function useSetupState(options: { enabled: boolean }) {
    return useQuery({
        queryKey: setupKeys.state(),
        queryFn: () => setupClient.setup.getState({}),
        enabled: options.enabled,
        staleTime: 15_000,
        gcTime: 60_000,
        // A second tab (or another operator) can finish the install at any time. Poll until it is
        // complete so this page notices, instead of offering a wizard over a configured node.
        refetchInterval: (query) =>
            query.state.data?.state === 'completed' ? false : 5_000,
    })
}

/**
 * The host checks. Read-only: `ready: false` is data for the screen, not an error. The claim
 * travels in the cookie or the link plugin's header, so no caller has to remember it.
 */
export function useSetupPreflight(options: { enabled: boolean }) {
    return useQuery({
        queryKey: setupKeys.preflight(),
        queryFn: async () => {
            const report = await setupClient.setup.getPreflight({})
            // The client does not validate response shapes. During some phases the service answers this route with
            // something that is not a report (an error body, a "done" notice); rendering that crashed the page on
            // `report.checks.filter`. Refuse it here so the screen shows its normal "could not check" state.
            if (!Array.isArray((report as { checks?: unknown }).checks)) {
                throw new Error(
                    'The host checks answered in an unexpected form. Try again in a moment.'
                )
            }
            return report
        },
        enabled: options.enabled,
        staleTime: 15_000,
        gcTime: 60_000,
    })
}

/**
 * The live phase of an installation, polled from `/setup/health`.
 *
 * Why not `getState`: it is answered from the saved node row and only ever says "not started" or
 * "completed", so it cannot tell a second tab that an install is running right now. The health
 * endpoint carries the phase in the body of both its 200 and its 503 answers.
 *
 * A failed read is not something the operator can act on (the service may be between phases, or
 * the ingress may be swapping), so the query resolves to `null` for "could not read it" and the
 * page falls back to the saved state.
 */
async function readPhase(): Promise<PhaseSnapshot | null> {
    try {
        const response = await fetch('/setup/health', {
            headers: { accept: 'application/json' },
            cache: 'no-store',
        })
        const body: unknown = await response.json().catch(() => null)
        return parsePhase(body)
    } catch {
        return null
    }
}

export function useSetupPhase(options: { enabled: boolean }) {
    return useQuery({
        queryKey: setupKeys.phase(),
        queryFn: readPhase,
        enabled: options.enabled,
        refetchInterval: 3_000,
        refetchIntervalInBackground: false,
        staleTime: 0,
        gcTime: 0,
        retry: false,
    })
}

/** Test a PostgreSQL URL: instant feedback, no side effects. */
export function useProbeDatabase() {
    return useMutation({
        mutationFn: async (databaseUrl: string) => {
            const response = await setupClient.setup.probeDatabase({
                databaseUrl,
            })
            return response.body
        },
    })
}

/** Start provisioning in the background; progress arrives on the stream. */
export function useTriggerInitialize() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: (input: SetupInitializeInput) => {
            // The non-secret draft is saved FIRST, before the request can fail: an operator whose
            // trigger was refused (403 claim, 409 configured) reloads into the same answers.
            saveSetupDraft(input)
            return setupClient.setup.triggerInitialize(input)
        },
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: setupKeys.state() })
            void queryClient.invalidateQueries({
                queryKey: setupKeys.nodeStatus(),
            })
        },
        // No toast: the page turns a refusal into the right screen (already complete, already
        // running) or an inline notice, in context.
        onError: () => undefined,
    })
}

/**
 * Where a completed setup sends the operator, as decided by the SERVER.
 *
 * The client cannot know whether a dashboard exists (a flag only the API owns), and deriving it
 * from `window.location` sent operators to a `web.<host>` with no router on an "API only" install.
 */
export function usePostSetupDestination(options: { enabled: boolean }) {
    return useQuery({
        queryKey: setupKeys.destination(),
        queryFn: () => setupClient.setup.getPostSetupDestination({}),
        enabled: options.enabled,
        staleTime: Infinity,
        gcTime: 60_000,
    })
}

/**
 * Do the API and the dashboard REALLY answer through the cluster ingress? Polled while enabled,
 * because the answer changes by itself during the ingress swap. NOT retried by TanStack
 * (`retry: false`): a failed call is itself part of the answer, since the API is legitimately
 * unreachable for a moment mid-swap, and the next poll tries again. The old result is dropped on
 * error so a stale "all good" can never outlive the platform going away.
 */
export function usePostSetupVerification(options: { enabled: boolean }) {
    return useQuery({
        queryKey: setupKeys.verification(),
        queryFn: () => setupClient.setup.getPostSetupVerification({}),
        enabled: options.enabled,
        refetchInterval: 2_000,
        retry: false,
        staleTime: 0,
        gcTime: 0,
    })
}

/** Run a failed handover again. */
export async function retryHandover(): Promise<{ accepted: boolean }> {
    const response = await setupClient.setup.retryHandover({})
    return response.body
}

/** Pending post-setup hints. A node whose API is not up yet answers with an error: no hints. */
export function usePostSetupHints(options: { enabled: boolean }) {
    return useQuery({
        queryKey: setupKeys.hints(),
        queryFn: () => setupClient.setup.listPostSetupHints({}),
        enabled: options.enabled,
        staleTime: 30_000,
        retry: false,
    })
}

export function useDismissHint() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: async (hintId: SetupHintId) => {
            const response = await setupClient.setup.dismissPostSetupHint({
                hintId,
            })
            return response.body
        },
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: setupKeys.hints() })
        },
    })
}

/** This node's mesh state, read from its agent. On demand only, never polled. */
export function useMeshStatus() {
    return useQuery({
        queryKey: setupKeys.mesh(),
        queryFn: () => setupClient.setup.getMeshStatus({}),
        staleTime: 0,
        gcTime: 30_000,
        retry: false,
    })
}

export function useJoinMesh() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: async (input: SetupMeshJoinInput) => {
            const response = await setupClient.setup.joinMesh(input)
            return response.body
        },
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: setupKeys.mesh() })
        },
    })
}

export function useIssueMeshToken() {
    return useMutation({
        mutationFn: async (input: SetupMeshTokenInput) => {
            const response = await setupClient.setup.issueMeshToken(input)
            return response.body
        },
    })
}
