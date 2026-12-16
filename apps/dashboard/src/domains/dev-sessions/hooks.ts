'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query/tanstack'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { devSessionsEndpoints } from './endpoints'
import { devSessionsInvalidations } from './invalidations'

import type {
    DevSessionHistoryResult,
    HeartbeatDevSessionInput,
    HeartbeatDevSessionResult,
    SetDevSessionCapabilityBody,
    SetDevSessionCapabilityResult,
    StartDevSessionResult,
    StopDevSessionResult,
} from './types'

interface Done<T> {
    onSuccess?: (data: T) => void
}

/**
 * The panel's one read: the live session plus the development capability.
 * No polling — a write invalidates it (see
 * `invalidations.ts`), exactly like the services domain.
 */
export function useCurrentDevSession(
    serviceId: string,
    options: { enabled?: boolean } = {}
) {
    return useQuery({
        ...devSessionsEndpoints.current.queryOptions({
            input: { query: { serviceId } },
        }),
        placeholderData: keepPreviousData,
        enabled: options.enabled ?? serviceId !== '',
    })
}

export function useDevSessionHistory(
    serviceId: string,
    sessionId: string | null,
    limit?: number
) {
    return useQuery({
        ...devSessionsEndpoints.history.queryOptions({
            input: {
                query: {
                    serviceId,
                    sessionId: sessionId ?? '',
                    ...(limit === undefined ? {} : { limit }),
                },
            },
        }),
        enabled: serviceId !== '' && sessionId !== null && sessionId !== '',
        placeholderData: keepPreviousData,
    })
}

/**
 * Start a dev session. The mutation result — the only place a token ever
 * appears — is handed to `done.onSuccess` for component state only; it is
 * never written to a query. Success (including `alreadyRunning`, with a null
 * token) invalidates `current`.
 */
export function useStartDevSession(
    serviceId: string,
    done?: Done<StartDevSessionResult>
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        devSessionsEndpoints,
        devSessionsInvalidations,
        qc
    )
    return useMutationToast<StartDevSessionResult>({
        label: 'Start dev session',
        success: (data) =>
            data.alreadyRunning
                ? 'Dev session already running'
                : 'Dev session started',
        mutationFn: () =>
            devSessionsEndpoints.start.call({ body: { serviceId } }),
        onSuccess: enhanced.start.withInvalidationOnSuccess((data) =>
            done?.onSuccess?.(data)
        ),
    })
}

export function useStopDevSession(
    serviceId: string,
    done?: Done<StopDevSessionResult>
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        devSessionsEndpoints,
        devSessionsInvalidations,
        qc
    )
    return useMutationToast<StopDevSessionResult>({
        label: 'Stop dev session',
        success: 'Dev session stopped',
        mutationFn: () =>
            devSessionsEndpoints.stop.call({ body: { serviceId } }),
        onSuccess: enhanced.stop.withInvalidationOnSuccess((data) =>
            done?.onSuccess?.(data)
        ),
    })
}

/**
 * Keep-alive for a running session. The caller presents the one-time token
 * as the call input only (the BFF contract is strict `{sessionId, token}`,
 * hash at rest server-side); this hook never caches, persists or logs it.
 * The panel schedules bounded heartbeats while it holds a reveal token.
 */
export function useHeartbeatDevSession(done?: Done<HeartbeatDevSessionResult>) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        devSessionsEndpoints,
        devSessionsInvalidations,
        qc
    )
    return useMutationToast<
        HeartbeatDevSessionResult,
        Error,
        HeartbeatDevSessionInput
    >({
        label: 'Send heartbeat',
        success: 'Heartbeat recorded',
        mutationFn: (input) =>
            devSessionsEndpoints.heartbeat.call({ body: input }),
        onSuccess: enhanced.heartbeat.withInvalidationOnSuccess((data) =>
            done?.onSuccess?.(data)
        ),
    })
}

/** Turn the development capability on/off for this service's environment. */
export function useSetDevSessionCapability(
    serviceId: string,
    done?: Done<SetDevSessionCapabilityResult>
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        devSessionsEndpoints,
        devSessionsInvalidations,
        qc
    )
    return useMutationToast<
        SetDevSessionCapabilityResult,
        Error,
        SetDevSessionCapabilityBody
    >({
        label: 'Update development capability',
        success: 'Development capability updated',
        mutationFn: (body) =>
            devSessionsEndpoints.setCapability.call({
                body: { serviceId, ...body },
            }),
        onSuccess: enhanced.setCapability.withInvalidationOnSuccess((data) =>
            done?.onSuccess?.(data)
        ),
    })
}
