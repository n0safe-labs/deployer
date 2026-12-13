'use client'

import { useEffect } from 'react'

import type { UpgradeChannel } from '@deployer/bff-contracts'

import { orpc, orpcClient } from '@/lib/orpc'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/use-mutation-toast'

import {
    applyBody,
    beginBody,
    planBody,
    preflightReadyCopy,
    rollbackBody,
} from './model'

/**
 * How often an open upgrade screen re-reads the release channel documents.
 *
 * This is not live platform data: it is a release catalogue that changes when a
 * release is published, so the screen does not poll it and the status read stays
 * on demand. The timer is one `setTimeout`, rescheduled only after a completed
 * read, and it never runs for a non-operator or after unmount.
 */
export const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000

/**
 * The `/upgrade` screen's data and mutations.
 *
 * The orchestrator exposes no upgrade stream. Status is a durable read: the page
 * reads it on open, after every mutation, or when the operator asks for Refresh.
 * No timer rereads the status, and nothing polls it in a background tab. No
 * mutation is ever sent without `confirm: true`, and apply/rollback carry the id
 * the coordinator issued.
 */
export function useUpgradeStatus(enabled = true) {
    return useQuery({
        ...orpc.upgrade.status.queryOptions({ input: {} }),
        enabled,
    })
}

/**
 * The advisory update check: stable and canary, with the releases between the
 * running version and the newest one. A failure to read a release document is
 * part of the answer (`warnings`/`source`), so this query only errors when the
 * BFF itself cannot answer.
 */
export function useUpgradeUpdates(enabled = true) {
    const query = useQuery({
        ...orpc.upgrade.updates.queryOptions({ input: {} }),
        enabled,
        staleTime: 60_000,
    })
    const { dataUpdatedAt, refetch } = query

    useEffect(() => {
        if (!enabled) return
        const timer = setTimeout(() => {
            void refetch()
        }, UPDATE_CHECK_INTERVAL_MS)
        return () => {
            clearTimeout(timer)
        }
    }, [enabled, dataUpdatedAt, refetch])

    return query
}

/**
 * The control plane's recorded history. It is read when the screen opens and
 * after every mutation that can add or change a row; it never polls.
 */
export function useUpgradeRuns(limit = 10, enabled = true) {
    return useQuery({
        ...orpc.upgrade.runs.queryOptions({
            input: { query: { limit } },
        }),
        enabled,
        staleTime: 15_000,
    })
}

/**
 * Run the advisory preflight. POST because it reads release documents and the
 * database, but it records nothing; the button says "Run preflight", not
 * "Verify node", because images and disk stay unknown here.
 */
export function useUpgradePreflight() {
    return useMutationToast({
        label: 'Run preflight',
        success: (report) => preflightReadyCopy(report),
        mutationFn: (input: {
            readonly channel: UpgradeChannel
            readonly targetVersion?: string
        }) => orpcClient.upgrade.preflight(input),
    })
}

export function usePlanUpgrade() {
    return useMutationToast({
        label: 'Plan upgrade',
        success: (plan) => `Upgrade plan ${plan.planId} recorded`,
        mutationFn: (channel: UpgradeChannel) =>
            orpcClient.upgrade.plan(planBody(channel)),
        invalidate: [
            orpc.upgrade.status.key(),
            orpc.upgrade.runs.key(),
            orpc.upgrade.updates.key(),
        ],
    })
}

export function useBeginUpgrade() {
    return useMutationToast({
        label: 'Begin upgrade',
        success: (status) =>
            status.operationId === null
                ? 'Upgrade operation was not started'
                : `Upgrade operation ${status.operationId} begun`,
        mutationFn: (planId: string) =>
            orpcClient.upgrade.begin(beginBody(planId)),
        invalidate: [orpc.upgrade.status.key(), orpc.upgrade.runs.key()],
    })
}

export function useApplyUpgrade() {
    return useMutationToast({
        label: 'Apply upgrade',
        success: (status) => `Upgrade is ${status.status}`,
        mutationFn: (operationId: string) =>
            orpcClient.upgrade.apply(applyBody(operationId)),
        invalidate: [orpc.upgrade.status.key(), orpc.upgrade.runs.key()],
    })
}

export function useRollbackUpgrade() {
    return useMutationToast({
        label: 'Roll back upgrade',
        success: (status) => `Upgrade is ${status.status}`,
        mutationFn: (operationId: string) =>
            orpcClient.upgrade.rollback(rollbackBody(operationId)),
        invalidate: [orpc.upgrade.status.key(), orpc.upgrade.runs.key()],
    })
}
