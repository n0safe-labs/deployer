'use client'

import { useQuery } from '@/lib/query/tanstack'

import type { ComposeSnapshot, ComposeSource } from './compose-source'
import {
    composeReviewSourcePayload,
    type ServerComposeReviewView,
} from './compose-review-server'
import { topologyEndpoints } from '../endpoints'

/**
 * The server's compose review for one service. Disabled unless the caller knows
 * the service is a compose service; a non-compose service has no row to read.
 */
export function useServiceComposeReview(serviceId: string, enabled: boolean) {
    return useQuery({
        ...topologyEndpoints.composeReviewGet.queryOptions({
            input: { params: { serviceId } },
        }),
        enabled: enabled && serviceId !== '',
        staleTime: 15_000,
    })
}

/** The block plan: record what a fresh read found, without moving the baseline. */
export function planServiceComposeReview(
    serviceId: string,
    source: Pick<ComposeSource, 'appId' | 'owner' | 'repo' | 'branch' | 'path'>,
    snapshot: ComposeSnapshot
): Promise<ServerComposeReviewView> {
    return topologyEndpoints.composeReviewPlan.call({
        params: { serviceId },
        body: {
            snapshot,
            source: composeReviewSourcePayload(source, snapshot),
        },
    })
}

/** The reviewer's accept: make the snapshot the baseline the gate trusts. */
export function applyServiceComposeReview(
    serviceId: string,
    source: Pick<ComposeSource, 'appId' | 'owner' | 'repo' | 'branch' | 'path'>,
    snapshot: ComposeSnapshot,
    view: Pick<
        ServerComposeReviewView,
        'version' | 'fingerprint' | 'reviewedFingerprint'
    >
): Promise<ServerComposeReviewView> {
    const fingerprint = view.fingerprint ?? view.reviewedFingerprint
    if (fingerprint === null) {
        return Promise.reject(
            new Error('The compose review has no fingerprint to accept.')
        )
    }
    return topologyEndpoints.composeReviewApply.call({
        params: { serviceId },
        body: {
            expectedVersion: view.version,
            fingerprint,
            snapshot,
            source: composeReviewSourcePayload(source, snapshot),
        },
    })
}
