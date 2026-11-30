'use client'

import { useQuery } from '@tanstack/react-query'

import { parsePhase, type PhaseSnapshot } from './surface'

/**
 * The live phase of an installation, polled from `/setup/health`.
 *
 * Why this and not the wizard's `getState`: `getState` is answered from the saved
 * node row and only ever says "not started" or "completed", so it cannot tell a
 * second tab that an install is running right now. The health endpoint carries the
 * phase (clustering, launching, provisioning, handover, failed) in the body of
 * both its 200 and its 503 answers.
 *
 * A failed read is not an error the operator can act on: the setup process may be
 * between phases, or the ingress may be swapping. The query resolves to `null` for
 * "could not read it" and the page falls back to the saved state.
 */
const POLL_MS = 3_000

async function readPhase(): Promise<PhaseSnapshot | null> {
    try {
        const response = await fetch('/setup/health', {
            headers: { accept: 'application/json' },
            cache: 'no-store',
        })
        const body: unknown = await response.json().catch(() => null)
        return parsePhase(body)
    } catch {
        return null
    }
}

export function useSetupPhase() {
    return useQuery({
        queryKey: ['setup', 'phase'],
        queryFn: readPhase,
        refetchInterval: POLL_MS,
        refetchIntervalInBackground: false,
        staleTime: 0,
        gcTime: 0,
        retry: false,
    })
}
