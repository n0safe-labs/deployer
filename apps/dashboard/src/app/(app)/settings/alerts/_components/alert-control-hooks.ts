'use client'

import {
    keepPreviousData,
    useMutation,
    useQueryClient,
} from '@tanstack/react-query'

import type {
    AlertRuleCreate,
    AlertRuleUpdate,
    AlertSilenceCreate,
    AlertSilenceUpdate,
} from '@deployer/bff-contracts/modules/alerts'

import { useQuery } from '@/lib/query/tanstack'

import { alertOrpc } from './client'

const RULES = [alertOrpc.rules.key()] as const

/**
 * Rules, silences and the last evaluation in one read.
 *
 * The BFF evaluates platform alerts while composing this overview, so a read is
 * also the dispatch trigger. One query for the whole control panel keeps a page
 * load from evaluating twice.
 */
export function useAlertRulesOverview() {
    return useQuery({
        ...alertOrpc.rules.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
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
