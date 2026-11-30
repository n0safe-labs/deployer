'use client'

/**
 * Hooks for alerts, health checks and the status page.
 *
 * Real: `useIncidentHistory` (the inbox incident ledger). Everything else is sample data behind
 * the same shape a procedure would have, so a screen moves to a real one by replacing the body of
 * its hook (look for `useMockQuery` / `useMockMutation`). Notification channels are not here:
 * screens read them with `useChannels` from `@/domains/integrations/hooks`.
 */

import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'

import { useService } from '@/domains/services/hooks'
import { orpc, orpcClient } from '@/lib/orpc'
import { useMutationToast } from '@/lib/use-mutation-toast'
import { useMockMutation, useMockQuery } from '@/mocks/use-mock'

import {
    addPresets,
    buildHealth,
    createSilence,
    defaultHealthConfig,
    deleteRule,
    deleteStatusIncident,
    expireSilence,
    healthConfigStore,
    historyStore,
    postStatusUpdate,
    rulesStore,
    runCheckNow,
    saveHealthConfig,
    saveRule,
    saveStatusPage,
    setRuleEnabled,
    silencesStore,
    statusPageStore,
    statusPostsStore,
    type AlertEvent,
    type AlertRule,
    type AlertRuleInput,
    type CheckRun,
    type HealthConfig,
    type HealthRange,
    type HealthView,
    type Silence,
    type StatusPageConfig,
} from './mock-data'
import {
    groupIncidents,
    type AlertScope,
    type CheckType,
    type StatusIncident,
    type StatusPost,
} from './model'

// ─── Alert rules (sample) ───────────────────────────────────────────────────

const RULES = [['alert-rules']] as const

export function useAlertRules() {
    return useMockQuery<AlertRule[]>(['alert-rules'], () => rulesStore.get())
}

export function useSaveRule(done?: () => void) {
    return useMockMutation<{ id?: string; input: AlertRuleInput }, AlertRule>({
        label: 'Save rule',
        success: (rule, variables) =>
            variables.id === undefined ? `Rule ${rule.name} created` : `Rule ${rule.name} saved`,
        run: ({ id, input }) => saveRule(input, id),
        invalidate: RULES,
        onSuccess: () => done?.(),
    })
}

export function useToggleRule() {
    return useMockMutation<{ id: string; name: string; enabled: boolean }>({
        label: 'Update rule',
        success: (_data, variables) =>
            variables.enabled ? `${variables.name} is on` : `${variables.name} is off`,
        run: ({ id, enabled }) => {
            setRuleEnabled(id, enabled)
        },
        invalidate: RULES,
        latency: 160,
    })
}

export function useDeleteRule() {
    return useMockMutation<{ id: string; name: string }>({
        label: 'Delete rule',
        success: (_data, variables) => `Rule ${variables.name} deleted`,
        run: ({ id }) => {
            deleteRule(id)
        },
        invalidate: RULES,
    })
}

export function useAddPresets(done?: () => void) {
    return useMockMutation<readonly string[], number>({
        label: 'Add rules',
        success: (count) => (count === 1 ? '1 rule added' : `${String(count)} rules added`),
        run: (ids) => addPresets(ids),
        invalidate: RULES,
        onSuccess: () => done?.(),
    })
}

/** A simulated send: nothing leaves the browser. Swap for a real "test rule" procedure. */
export function useSendTestAlert() {
    return useMockMutation<{ name: string }>({
        label: 'Send test alert',
        success: (_data, variables) =>
            `Test alert for ${variables.name} simulated, nothing was delivered`,
        run: () => undefined,
        latency: 700,
    })
}

// ─── Silences (sample) ──────────────────────────────────────────────────────

const SILENCES = [['alert-silences']] as const

export function useSilences() {
    return useMockQuery<Silence[]>(['alert-silences'], () => silencesStore.get())
}

export function useCreateSilence(done?: () => void) {
    return useMockMutation<{ scope: AlertScope; reason: string; minutes: number }, Silence>({
        label: 'Create silence',
        success: 'Silence created',
        run: (input) => createSilence(input),
        invalidate: SILENCES,
        onSuccess: () => done?.(),
    })
}

export function useExpireSilence() {
    return useMockMutation<{ id: string }>({
        label: 'End silence',
        success: 'Silence ended, alerts are on again',
        run: ({ id }) => {
            expireSilence(id)
        },
        invalidate: SILENCES,
        latency: 200,
    })
}

// ─── History ────────────────────────────────────────────────────────────────

/** Past alerts from alert rules. Sample until rules are evaluated by the backend. */
export function useAlertHistory() {
    return useMockQuery<AlertEvent[]>(['alert-history'], () => historyStore.get())
}

/**
 * Real incidents from the inbox ledger (last 30 days), optionally for one service. The list
 * procedure accepts `serviceId`; the shared inbox hook does not expose it, so this one calls it.
 */
export function useIncidentHistory(options: { serviceId?: string; limit?: number } = {}) {
    const limit = options.limit ?? 50
    return useQuery({
        ...orpc.inbox.incidentList.queryOptions({
            input: {
                query: {
                    ...(options.serviceId === undefined ? {} : { serviceId: options.serviceId }),
                    limit,
                    offset: 0,
                },
            },
        }),
        refetchInterval: 30_000,
        placeholderData: keepPreviousData,
    })
}

// ─── Health checks (sample) ─────────────────────────────────────────────────

/** The saved check configuration; `realPath` is the service's real health check path. */
/** The probe settings the service row stores, laid over the screen's defaults. */
function persistedHealth(
    base: HealthConfig,
    service: {
        healthCheckPath: string | null
        healthCheckInterval: number | null
        healthCheckTimeout: number | null
        healthCheckRetries: number | null
        healthCheckPort: number | null
        healthCheckStartPeriod: number | null
        healthCheckExpectedStatus: number | null
        healthCheckCommand: string | null
    } | null,
    realPath: string | null
): HealthConfig {
    if (service === null) return { ...base, path: realPath ?? base.path }
    const command = service.healthCheckCommand ?? ''
    const type: CheckType = command !== '' ? 'command' : 'http'
    return {
        ...base,
        type,
        path: realPath ?? service.healthCheckPath ?? base.path,
        port: service.healthCheckPort === null ? '' : String(service.healthCheckPort),
        command,
        expectedStatus:
            service.healthCheckExpectedStatus === null
                ? base.expectedStatus
                : String(service.healthCheckExpectedStatus),
        intervalSeconds: service.healthCheckInterval ?? base.intervalSeconds,
        timeoutSeconds: service.healthCheckTimeout ?? base.timeoutSeconds,
        retries: service.healthCheckRetries ?? base.retries,
        gracePeriodSeconds: service.healthCheckStartPeriod ?? base.gracePeriodSeconds,
    }
}

export function useHealthConfig(serviceId: string, realPath: string | null) {
    const query = useService(serviceId)
    const base = defaultHealthConfig(realPath)
    const data = useMemo<HealthConfig>(
        () => persistedHealth(base, query.data?.service ?? null, realPath),
        [base, query.data?.service, realPath]
    )
    return {
        data,
        isPending: query.isPending,
        isError: query.isError,
        refetch: query.refetch,
    }
}

export function useSaveHealthConfig(serviceId: string, done?: () => void) {
    return useMutationToast({
        label: 'Save check settings',
        success: 'Check settings saved',
        mutationFn: (config: HealthConfig) => {
            const port = Number(config.port.trim())
            const expected = config.expectedStatus.trim()
            return orpcClient.services.update({
                params: { serviceId },
                body: {
                    healthCheckPath:
                        config.type === 'http' && config.path.trim() !== ''
                            ? config.path.trim()
                            : null,
                    healthCheckPort:
                        config.type === 'http' && Number.isInteger(port) && port > 0
                            ? port
                            : null,
                    healthCheckCommand:
                        config.type === 'command' && config.command.trim() !== ''
                            ? config.command.trim()
                            : null,
                    healthCheckInterval: config.intervalSeconds,
                    healthCheckTimeout: config.timeoutSeconds,
                    healthCheckRetries: config.retries,
                    healthCheckStartPeriod: config.gracePeriodSeconds,
                    // A single status code is storable; a range ("200-299") is not, and stays local.
                    healthCheckExpectedStatus: /^\d{3}$/.test(expected)
                        ? Number(expected)
                        : null,
                },
            })
        },
        invalidate: [orpc.services.key()],
        onSuccess: () => done?.(),
    })
}

export function useServiceHealth(serviceId: string, range: HealthRange, config: HealthConfig | undefined) {
    return useMockQuery<HealthView>(
        ['service-health', serviceId, range, config?.intervalSeconds ?? 0, config?.timeoutSeconds ?? 0],
        () => buildHealth(serviceId, range, config ?? defaultHealthConfig(null)),
        { enabled: config !== undefined }
    )
}

/** Runs a check now. The row it produces joins the recent checks. */
export function useRunCheck(serviceId: string, config: HealthConfig | undefined) {
    return useMockMutation<void, CheckRun>({
        label: 'Run check now',
        success: (run) =>
            run.result === 'pass'
                ? `Check passed in ${String(run.latencyMs)} ms`
                : 'Check failed',
        run: () => runCheckNow(serviceId, config ?? defaultHealthConfig(null)),
        invalidate: [['service-health', serviceId]],
        latency: 600,
    })
}

// ─── Status page (sample) ───────────────────────────────────────────────────

const STATUS_PAGE = [['status-page']] as const
const STATUS_POSTS = [['status-posts']] as const

export function useStatusPage() {
    return useMockQuery<StatusPageConfig>(['status-page'], () => statusPageStore.get())
}

export function useSaveStatusPage(done?: () => void) {
    return useMockMutation<StatusPageConfig>({
        label: 'Save status page',
        success: 'Status page saved',
        run: (config) => {
            saveStatusPage(config)
        },
        invalidate: STATUS_PAGE,
        onSuccess: () => done?.(),
    })
}

export function useStatusIncidents() {
    return useMockQuery<StatusIncident[]>(['status-posts'], () =>
        groupIncidents(statusPostsStore.get())
    )
}

export function usePostStatusUpdate(done?: () => void) {
    return useMockMutation<
        {
            incidentId: string | null
            title: string
            status: StatusPost['status']
            message: string
            serviceIds: readonly string[]
        },
        StatusPost
    >({
        label: 'Post update',
        success: 'Update posted',
        run: (input) => postStatusUpdate(input),
        invalidate: STATUS_POSTS,
        onSuccess: () => done?.(),
    })
}

export function useDeleteStatusIncident() {
    return useMockMutation<{ incidentId: string }>({
        label: 'Delete incident',
        success: 'Incident removed from the status page',
        run: ({ incidentId }) => {
            deleteStatusIncident(incidentId)
        },
        invalidate: STATUS_POSTS,
    })
}
