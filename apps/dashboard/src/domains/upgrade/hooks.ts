'use client'

import { orpc, orpcClient } from '@/lib/orpc'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/use-mutation-toast'

import { applyBody, beginBody, planBody, rollbackBody } from './model'

/**
 * The `/upgrade` screen's data and mutations.
 *
 * The orchestrator exposes no upgrade stream. Status is a durable read: the page
 * reads it on open, after every mutation, or when the operator asks for Refresh.
 * No timer rereads it, and nothing polls in a background tab. No mutation is ever
 * sent without `confirm: true`, and apply/rollback carry the id the coordinator
 * issued.
 */
export function useUpgradeStatus(enabled = true) {
    return useQuery({
        ...orpc.upgrade.status.queryOptions({ input: {} }),
        enabled,
    })
}

export function usePlanUpgrade() {
    return useMutationToast({
        label: 'Plan upgrade',
        success: (plan) => `Upgrade plan ${plan.planId} recorded`,
        mutationFn: () => orpcClient.upgrade.plan(planBody()),
        invalidate: [orpc.upgrade.status.key()],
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
        invalidate: [orpc.upgrade.status.key()],
    })
}

export function useApplyUpgrade() {
    return useMutationToast({
        label: 'Apply upgrade',
        success: (status) => `Upgrade is ${status.status}`,
        mutationFn: (operationId: string) =>
            orpcClient.upgrade.apply(applyBody(operationId)),
        invalidate: [orpc.upgrade.status.key()],
    })
}

export function useRollbackUpgrade() {
    return useMutationToast({
        label: 'Roll back upgrade',
        success: (status) => `Upgrade is ${status.status}`,
        mutationFn: (operationId: string) =>
            orpcClient.upgrade.rollback(rollbackBody(operationId)),
        invalidate: [orpc.upgrade.status.key()],
    })
}
