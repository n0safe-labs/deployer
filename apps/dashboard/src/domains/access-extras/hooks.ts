'use client'

import { useCallback, useMemo } from 'react'

import { usePeople } from '@/domains/access/hooks'
import { createStore, useStore } from '@/lib/store'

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

// ── Access review (MOCK decisions over real people) ──────────────────────────

interface ReviewState {
    decisions: Record<string, ReviewDecision>
    completed: { at: string; summary: ReviewSummary; removed: string[] } | null
}

const reviewStore = createStore<ReviewState>(() => ({
    decisions: {},
    completed: null,
}))

export function useReview() {
    const state = useStore(reviewStore)
    const decide = useCallback(
        (id: string, decision: ReviewDecision | null) => {
            reviewStore.update((current) => {
                const next = { ...current.decisions }
                if (decision === null) Reflect.deleteProperty(next, id)
                else next[id] = decision
                return { ...current, decisions: next }
            })
        },
        []
    )
    const complete = useCallback((people: readonly { id: string }[]) => {
        const current = reviewStore.get()
        reviewStore.set({
            ...current,
            completed: {
                at: new Date().toISOString(),
                summary: summarizeReview(people, current.decisions),
                removed: people
                    .filter(
                        (person) => current.decisions[person.id] === 'remove'
                    )
                    .map((person) => person.id),
            },
        })
    }, [])
    const restart = useCallback(() => {
        reviewStore.reset()
    }, [])
    return { ...state, decide, complete, restart }
}
