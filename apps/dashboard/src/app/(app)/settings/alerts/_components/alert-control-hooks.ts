'use client'

import {
    keepPreviousData,
    useMutation,
    useQueryClient,
} from '@tanstack/react-query'

import type {
    AlertRuleCreate,
    AlertRuleDryRunInput,
    AlertRuleUpdate,
    AlertSilenceCreate,
    AlertSilenceUpdate,
} from '@deployer/bff-contracts/modules/alerts'

import {
    alertRuleHistoryQuery,
    type AlertRuleHistoryFilter,
} from '@/domains/alerts/model'
import { useQuery } from '@/lib/query/tanstack'

import { alertOrpc } from './client'

const RULES = alertOrpc.rules.key()
const HISTORY = alertOrpc.ruleHistory.key()

/**
 * Rules, silences and the persisted evaluator heartbeat in one read.
 *
 * Read-only: the background worker owns evaluation and dispatch. One query for
 * the whole control panel keeps a page load from reading twice.
 */
export function useAlertRulesOverview() {
    return useQuery({
        ...alertOrpc.rules.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
    })
}

/**
 * Persisted match history, recent test runs and the evaluator status.
 *
 * GET query-only read with optional rule/source filters and a fixed limit.
 * Manual refresh only: no polling or refetch interval.
 */
export function useAlertRuleHistory(filter: AlertRuleHistoryFilter = {}) {
    return useQuery({
        ...alertOrpc.ruleHistory.queryOptions({
            input: { query: alertRuleHistoryQuery(filter) },
        }),
        placeholderData: keepPreviousData,
    })
}

/** Evaluate a draft or saved rule without saving or dispatching. */
export function useDryRunAlertRule() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: (input: AlertRuleDryRunInput) =>
            alertOrpc.dryRunRule.call(input),
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: HISTORY })
        },
    })
}

export function useCreateAlertRule(onSaved?: () => void) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: (input: AlertRuleCreate) =>
            alertOrpc.createRule.call(input),
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: RULES })
            onSaved?.()
        },
    })
}

export function useUpdateAlertRule(onSaved?: () => void) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: (input: { id: string; body: AlertRuleUpdate }) =>
            alertOrpc.updateRule.call({
                params: { id: input.id },
                body: input.body,
            }),
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: RULES })
            onSaved?.()
        },
    })
}

export function useDeleteAlertRule(onDeleted?: () => void) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: (id: string) =>
            alertOrpc.deleteRule.call({ params: { id } }),
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: RULES })
            onDeleted?.()
        },
    })
}

export function useCreateAlertSilence(onSaved?: () => void) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: (input: AlertSilenceCreate) =>
            alertOrpc.createSilence.call(input),
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: RULES })
            onSaved?.()
        },
    })
}

export function useUpdateAlertSilence(onSaved?: () => void) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: (input: { id: string; body: AlertSilenceUpdate }) =>
            alertOrpc.updateSilence.call({
                params: { id: input.id },
                body: input.body,
            }),
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: RULES })
            onSaved?.()
        },
    })
}

export function useDeleteAlertSilence(onDeleted?: () => void) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: (id: string) =>
            alertOrpc.deleteSilence.call({ params: { id } }),
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: RULES })
            onDeleted?.()
        },
    })
}
