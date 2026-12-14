'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import type { GuidedStepId } from '@deployer/bff-contracts/modules/onboarding'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query/tanstack'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { onboardingEndpoints } from './endpoints'
import { onboardingInvalidations } from './invalidations'

/**
 * Data hooks for the Board's onboarding panels.
 *
 * One read (`onboarding.state`) feeds the guided panel, the checklist and the
 * health sweep. Nothing polls: the state is re-read after each action below
 * (see `invalidations.ts`), on mount, and when the operator refreshes the
 * Board. Satisfaction, step completion and sweep verdicts are all derived
 * server-side; these hooks only move them to the screen.
 *
 * No capability gate is applied here: no house capability is pinned for
 * guided creation or a sweep run, so the server remains the authority and a
 * refusal surfaces as the mutation toast's error text.
 */
export function useOnboardingState() {
    return useQuery({
        ...onboardingEndpoints.state.queryOptions({ input: { query: {} } }),
        placeholderData: keepPreviousData,
    })
}

/** Runs one guided step server-side; the refreshed state shows the outcome. */
export function useRunGuidedStep() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        onboardingEndpoints,
        onboardingInvalidations,
        queryClient
    )
    return useMutationToast<unknown, Error, GuidedStepId>({
        label: 'Run guided step',
        success: 'Guided step updated',
        mutationFn: (stepId: GuidedStepId) =>
            onboardingEndpoints.runGuidedStep.call({ stepId }),
        onSuccess: enhanced.runGuidedStep.withInvalidationOnSuccess?.(() => {}),
    })
}

/** Records the guide dismissal server-side; the refreshed state hides it. */
export function useDismissGuide() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        onboardingEndpoints,
        onboardingInvalidations,
        queryClient
    )
    return useMutationToast<unknown, Error, void>({
        label: 'Dismiss guide',
        success: 'Guide dismissed',
        mutationFn: () => onboardingEndpoints.dismissGuide.call({}),
        onSuccess: enhanced.dismissGuide.withInvalidationOnSuccess?.(() => {}),
    })
}

/** Runs the health sweep server-side; the refreshed state replaces the report. */
export function useRunHealthSweep() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        onboardingEndpoints,
        onboardingInvalidations,
        queryClient
    )
    return useMutationToast<unknown, Error, void>({
        label: 'Run health sweep',
        success: 'Health sweep finished',
        mutationFn: () => onboardingEndpoints.runHealthSweep.call({}),
        onSuccess: enhanced.runHealthSweep.withInvalidationOnSuccess?.(
            () => {}
        ),
    })
}
