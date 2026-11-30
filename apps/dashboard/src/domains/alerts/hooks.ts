'use client'

/**
 * Hooks for alerts and the status page.
 *
 * Real: `useIncidentHistory` (the inbox incident ledger). Everything else is sample data behind
 * the same shape a procedure would have, so a screen moves to a real one by replacing the body of
 * its hook (look for `useMockQuery` / `useMockMutation`). Notification channels are not here:
 * screens read them with `useChannels` from `@/domains/integrations/hooks`.
 */

import { keepPreviousData, useQuery } from '@tanstack/react-query'

import { orpc } from '@/lib/orpc'
import { useMockMutation, useMockQuery } from '@/mocks/use-mock'

import {
    addPresets,
    createSilence,
    deleteRule,
    deleteStatusIncident,
    expireSilence,
    historyStore,
    postStatusUpdate,
    rulesStore,
    saveRule,
    saveStatusPage,
    setRuleEnabled,
    silencesStore,
    statusPageStore,
    statusPostsStore,
    type AlertEvent,
    type AlertRule,
    type AlertRuleInput,
    type Silence,
    type StatusPageConfig,
} from './mock-data'
import {
    groupIncidents,
    type AlertScope,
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
