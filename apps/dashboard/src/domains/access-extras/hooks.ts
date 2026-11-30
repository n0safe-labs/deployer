'use client'

import { useCallback, useMemo } from 'react'

import { usePeople } from '@/domains/access/hooks'
import { createStore, nextId, useStore } from '@/mocks/store'
import { useMockMutation, useMockQuery } from '@/mocks/use-mock'

import {
    keyUsage,
    loginHistory,
    personSecurity,
    sampleSecret,
    seedAccessRequests,
    type AccessRequest,
    type LoginEvent,
    type PersonSecurity,
    type RequestedRole,
} from './mock-data'
import {
    buildDirectory,
    resolveActor,
    resolveTarget,
    summarizeReview,
    type ActorDirectory,
    type ActorInput,
    type ActorView,
    type ReviewDecision,
    type ReviewSummary,
} from './model'

// ── Actor names (REAL: the users list) ───────────────────────────────────────

const DIRECTORY_PAGE = {
    q: '',
    role: '',
    status: 'all',
    sort: 'name',
    direction: 'asc',
    limit: 100,
    offset: 0,
} as const

export interface ActorNames {
    directory: ActorDirectory
    /** `true` once the people list has answered (or failed). */
    settled: boolean
    /** More people exist than were loaded, so some ids may stay unresolved. */
    partial: boolean
    /** The people list could not be read: ids stay as the log recorded them. */
    failed: boolean
    resolve: (actor: ActorInput) => ActorView
    resolveTarget: (targetId: string | null) => ActorView | null
}

/**
 * Turns the actor and target ids in the audit log into names and emails, using the real people
 * list (the first 100, which is every account on a small install). Ids it cannot resolve keep the
 * label the log recorded. Needs `user:list`; without it the hook fails quietly and ids stay raw.
 */
export function useActorNames(): ActorNames {
    const query = usePeople(DIRECTORY_PAGE)
    const items = query.data?.items
    const directory = useMemo(
        () =>
            buildDirectory(
                (items ?? []).map((user) => ({
                    id: user.id,
                    name: user.name,
                    email: user.email,
                }))
            ),
        [items]
    )
    const resolve = useCallback(
        (actor: ActorInput) => resolveActor(actor, directory),
        [directory]
    )
    const resolveTargetId = useCallback(
        (targetId: string | null) => resolveTarget(targetId, directory),
        [directory]
    )
    return {
        directory,
        settled: !query.isPending,
        partial: (query.data?.total ?? 0) > (items?.length ?? 0),
        failed: query.isError && query.data === undefined,
        resolve,
        resolveTarget: resolveTargetId,
    }
}

// ── API keys (MOCK overlay on the real list) ─────────────────────────────────

interface KeyOverlay {
    /** Scopes picked when the key was created in this tab. */
    scopes: string[]
    rotatedAt: string | null
}

const keyOverlay = createStore<Record<string, KeyOverlay>>(() => ({}))

export function useKeyOverlay(): Readonly<Record<string, KeyOverlay>> {
    return useStore(keyOverlay)
}

export function recordKeyScopes(keyId: string, scopes: readonly string[]): void {
    keyOverlay.update((all) => ({
        ...all,
        [keyId]: { scopes: [...scopes], rotatedAt: all[keyId]?.rotatedAt ?? null },
    }))
}

/** Daily requests for the last 14 days. Sample data until the service records usage. */
export function useKeyUsage(keyId: string, lastUsedAt: string | null): number[] {
    return useMemo(() => keyUsage(keyId, lastUsedAt), [keyId, lastUsedAt])
}

/** Rotate a key: gives a new secret to show once. Preview only; the real key is unchanged. */
export function useRotateKey(onRotated: (secret: string, keyName: string) => void) {
    return useMockMutation<{ id: string; name: string }, string>({
        label: 'Rotate API key',
        success: 'API key rotated',
        run: (key) => {
            keyOverlay.update((all) => ({
                ...all,
                [key.id]: {
                    scopes: all[key.id]?.scopes ?? [],
                    rotatedAt: new Date().toISOString(),
                },
            }))
            return sampleSecret(nextId(`rotate-${key.id}`))
        },
        onSuccess: (secret, key) => onRotated(secret, key.name),
    })
}

// ── Access review (MOCK decisions over real people) ──────────────────────────

interface ReviewState {
    decisions: Record<string, ReviewDecision>
    completed: { at: string; summary: ReviewSummary; removed: string[] } | null
}

const reviewStore = createStore<ReviewState>(() => ({ decisions: {}, completed: null }))

export function useReview() {
    const state = useStore(reviewStore)
    const decide = useCallback((id: string, decision: ReviewDecision | null) => {
        reviewStore.update((current) => {
            const next = { ...current.decisions }
            if (decision === null) delete next[id]
            else next[id] = decision
            return { ...current, decisions: next }
        })
    }, [])
    const complete = useCallback(
        (people: readonly { id: string }[]) => {
            const current = reviewStore.get()
            reviewStore.set({
                ...current,
                completed: {
                    at: new Date().toISOString(),
                    summary: summarizeReview(people, current.decisions),
                    removed: people
                        .filter((person) => current.decisions[person.id] === 'remove')
                        .map((person) => person.id),
                },
            })
        },
        []
    )
    const restart = useCallback(() => {
        reviewStore.reset()
    }, [])
    return { ...state, decide, complete, restart }
}

/** Sample last-active time and MFA status for a person. */
export function usePersonSecurity(id: string, isYou: boolean): PersonSecurity {
    return useMemo(() => personSecurity(id, isYou), [id, isYou])
}

// ── Sign-in history (MOCK) ───────────────────────────────────────────────────

export function useLoginHistory(userId: string) {
    return useMockQuery<LoginEvent[]>(['access', 'logins', userId], () => loginHistory(userId))
}

// ── Project access requests (MOCK) ───────────────────────────────────────────

const requestStore = createStore<Record<string, AccessRequest[]>>(() => ({}))

function requestsFor(projectId: string): AccessRequest[] {
    const all = requestStore.get()
    const existing = all[projectId]
    if (existing !== undefined) return existing
    const seeded = seedAccessRequests(projectId)
    requestStore.set({ ...all, [projectId]: seeded })
    return seeded
}

export function useAccessRequests(projectId: string) {
    return useMockQuery<AccessRequest[]>(['access', 'requests', projectId], () =>
        requestsFor(projectId)
    )
}

function settleRequest(
    projectId: string,
    id: string,
    change: Pick<AccessRequest, 'status'> & { grantedRole?: RequestedRole }
): void {
    const list = requestsFor(projectId)
    requestStore.update((all) => ({
        ...all,
        [projectId]: list.map((request) =>
            request.id === id ? { ...request, ...change } : request
        ),
    }))
}

export function useDecideRequest(projectId: string) {
    return useMockMutation<
        { id: string; name: string; decision: 'approved' | 'declined'; role: RequestedRole },
        { name: string; decision: 'approved' | 'declined' }
    >({
        label: 'Answer access request',
        success: (data) =>
            data.decision === 'approved'
                ? `Access approved for ${data.name}`
                : `Request from ${data.name} declined`,
        run: (input) => {
            settleRequest(projectId, input.id, {
                status: input.decision,
                ...(input.decision === 'approved' ? { grantedRole: input.role } : {}),
            })
            return { name: input.name, decision: input.decision }
        },
        invalidate: [['access', 'requests', projectId]],
    })
}
