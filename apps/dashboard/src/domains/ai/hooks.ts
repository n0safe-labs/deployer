'use client'

import {
    keepPreviousData,
    useMutation,
    useQueryClient,
} from '@tanstack/react-query'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query'

import { aiEndpoints } from './endpoints'
import { aiInvalidations } from './invalidations'

import type { AiKind } from './models'

/**
 * The AI namespace, aliased in `./endpoints`. The barrel
 * (`packages/contracts/bff/index.ts`) is wired by the primary; until it is,
 * `orpc.ai` is the one expected type-check error, kept on the endpoints line
 * so no other screen inherits it.
 */

/**
 * The assistant's API.
 *
 * Reads are durable: provider status and the recent-suggestion ledger read on open
 * and after a write, not on a timer. A generation is a POST, because it may cost
 * money and must have a recorded row even when it refuses.
 *
 * The contract is `@deployer/bff-contracts` → `modules/ai.ts`; the dashboard never
 * restates its shapes.
 */

export interface AiReference {
    incidentId?: string
    releaseId?: string
}

export interface AiSuggestInput extends AiReference {
    kind: AiKind
    /** Bounded by the form and again by the contract. */
    question?: string
}

/** Only the selected reference travels: an empty id is "no reference", not "all". */
function referenceQuery(reference: AiReference) {
    return {
        ...(reference.incidentId === undefined || reference.incidentId === ''
            ? {}
            : { incidentId: reference.incidentId }),
        ...(reference.releaseId === undefined || reference.releaseId === ''
            ? {}
            : { releaseId: reference.releaseId }),
    }
}

export function hasAiReference(reference: AiReference): boolean {
    return (
        (reference.incidentId !== undefined && reference.incidentId !== '') ||
        (reference.releaseId !== undefined && reference.releaseId !== '')
    )
}

/**
 * Provider/model and both kill-switch states. Never a key.
 *
 * `status`/`usage` are `read()` procedures: the builder leaves a required
 * `params.id` in the client input type even though these paths are
 * query-only (`/ai/status`, `/ai/usage` have no placeholder to fill). `''` is
 * the repo placeholder for an absent id (see `domains/docker-cleanup`); the
 * OpenAPI link drops params the path does not name.
 */
export function useAiStatus() {
    return useQuery({
        ...aiEndpoints.status.queryOptions({
            input: { params: { id: '' }, query: {} },
        }),
        placeholderData: keepPreviousData,
    })
}

/** The caller's own token/cost ledger summary and its bounded recent attempts. */
export function useAiUsage() {
    return useQuery({
        ...aiEndpoints.usage.queryOptions({
            input: { params: { id: '' }, query: { limit: 50 } },
        }),
        placeholderData: keepPreviousData,
    })
}

/** The newest suggestions for one input reference, newest first. */
export function useAiSuggestions(
    reference: AiReference,
    options: { enabled?: boolean } = {}
) {
    return useQuery({
        ...aiEndpoints.suggestions.queryOptions({
            input: { query: { ...referenceQuery(reference), limit: 10 } },
        }),
        enabled: options.enabled ?? true,
        // No keepPreviousData: the reference is the identity of this list. Showing
        // the previous incident's rows under a new incident would misattribute them.
    })
}

/**
 * Ask for one suggestion. No optimistic row and no local text: the block renders
 * only the server's recorded answer, and a refusal is a successful request whose
 * row says why it refused.
 */
export function useAiSuggest() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(aiEndpoints, aiInvalidations, qc)
    return useMutation(enhanced.suggest.mutationOptions({}))
}

/** Flip the platform kill switch. Only `settings:manage` may reach this route. */
export function useAiControlSet() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(aiEndpoints, aiInvalidations, qc)
    return useMutation(enhanced.controlSet.mutationOptions({}))
}
