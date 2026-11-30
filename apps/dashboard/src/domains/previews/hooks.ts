'use client'

import { useEffect, useMemo, useRef, useState } from 'react'

import {
    useDestroyPreview,
    useExtendPreview,
    useReleasePreviews,
} from '@/domains/releases/hooks'
import { orpc, orpcClient } from '@/lib/orpc'
import { useMutationToast } from '@/lib/use-mutation-toast'
import { generateLogEntry, formatLogClock } from '@/domains/service-runtime/logs-mock'
import { useMockMutation, useMockQuery } from '@/mocks/use-mock'
import { useStore } from '@/mocks/store'

import {
    buildLogLines,
    createManualPreview,
    eventsStore,
    extendMockPreview,
    fromMockPreview,
    fromRealPreview,
    getRules,
    localStore,
    mockPreviewsStore,
    previewEvents,
    previewResources,
    previewVariables,
    recordEvent,
    removeMockPreview,
    rulesStore,
    saveRules,
    updateLocal,
    type NewPreviewInput,
    type PreviewEvent,
    type PreviewResources,
    type PreviewRow,
    type PreviewRules,
    type PreviewVariableRow,
} from './mock-data'

import type { LogLine } from '@deployer/ui/dashboard'

/**
 * Hooks for the preview screens.
 *
 * REAL: the list of previews, extend and destroy (the releases procedures). Everything else is
 * sample data from `mock-data.ts`. `usePreviews` merges both into one `PreviewRow` list, so a
 * screen never knows which rows are which except through `row.mocked`.
 */

/** A clock that re-renders its caller every `intervalMs`. */
export function useNow(intervalMs = 1000): number {
    const [now, setNow] = useState(() => Date.now())
    useEffect(() => {
        const timer = setInterval(() => {
            setNow(Date.now())
        }, intervalMs)
        return () => {
            clearInterval(timer)
        }
    }, [intervalMs])
    return now
}

// ── list ─────────────────────────────────────────────────────────────────────

export function usePreviews(filter: { projectId?: string; serviceName?: string } = {}) {
    const real = useReleasePreviews(filter.projectId)
    const mocked = useStore(mockPreviewsStore)
    const local = useStore(localStore)
    const now = useNow(1000)
    const projectId = filter.projectId
    const serviceName = filter.serviceName

    const rows = useMemo<PreviewRow[]>(() => {
        const fromReal = (real.data?.items ?? []).map((item) =>
            fromRealPreview(item, local[item.id], now)
        )
        const fromMock = mocked.map((item) => fromMockPreview(item, local[item.id], now))
        return [...fromMock, ...fromReal]
            .filter((row) => projectId === undefined || row.projectId === projectId)
            .filter((row) => serviceName === undefined || row.serviceName === serviceName)
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    }, [real.data, mocked, local, now, projectId, serviceName])

    return {
        rows,
        now,
        isPending: real.isPending,
        isError: real.isError,
        /** The real list failed and there is nothing to show from an earlier read. */
        failed: real.isError && real.data === undefined,
        data: real.data,
        refetch: real.refetch,
        isFetching: real.isFetching,
    }
}

/** One preview by id, from the same merged list. */
export function usePreview(projectId: string, previewId: string) {
    const list = usePreviews({ projectId })
    const row = list.rows.find((entry) => entry.id === previewId)
    return {
        row,
        now: list.now,
        isPending: list.isPending,
        failed: list.failed,
        notFound: !list.isPending && !list.failed && row === undefined,
        refetch: list.refetch,
    }
}

// ── rules (sample) ───────────────────────────────────────────────────────────

/** SWAP: replace the read with the project's real preview settings procedure. */
export function usePreviewRules(projectId: string) {
    return useMockQuery(['preview-rules', projectId], () => getRules(projectId))
}

/** The saved rules of every project, for summaries. Sample data, so it is read straight from the store. */
export function useAllPreviewRules(): Record<string, PreviewRules> {
    return useStore(rulesStore)
}

export function useSavePreviewRules(projectId: string, onDone?: (rules: PreviewRules) => void) {
    return useMockMutation<PreviewRules, PreviewRules>({
        label: 'Save preview rules',
        success: 'Preview rules saved',
        run: (rules) => saveRules(projectId, rules),
        invalidate: [['preview-rules', projectId]],
        onSuccess: (saved) => {
            onDone?.(saved)
        },
    })
}

// ── create ───────────────────────────────────────────────────────────────────

export function useCreatePreview(onDone?: (preview: PreviewRow) => void) {
    return useMockMutation<NewPreviewInput, PreviewRow>({
        label: 'Create preview',
        success: (row) => `Building ${row.host}`,
        run: (input) => {
            const created = createManualPreview(input)
            return fromMockPreview(created, undefined, Date.now())
        },
        onSuccess: (row) => {
            onDone?.(row)
        },
    })
}

// ── actions ──────────────────────────────────────────────────────────────────

function hoursPhrase(hours: number): string {
    return hours % 24 === 0 ? `${String(hours / 24)} ${hours === 24 ? 'day' : 'days'}` : `${String(hours)} hours`
}

/**
 * Extend and destroy are real for backend previews and sample for previews created here;
 * redeploy and promote are sample for every row until the backend has them.
 */
export function usePreviewActions() {
    const realExtend = useExtendPreview()
    const realDestroy = useDestroyPreview()

    const mockExtend = useMockMutation<{ row: PreviewRow; hours: number }>({
        label: 'Extend preview',
        success: (_, v) => `Preview extended by ${hoursPhrase(v.hours)}`,
        run: ({ row, hours }) => {
            extendMockPreview(row.id, hours)
            recordEvent(row.id, {
                kind: 'extended',
                title: `Extended by ${hoursPhrase(hours)}`,
                actor: 'You',
            })
        },
    })
    const mockDestroy = useMockMutation<PreviewRow>({
        label: 'Destroy preview',
        success: 'Preview destroyed',
        run: (row) => {
            removeMockPreview(row.id)
        },
    })
    const redeploy = useMockMutation<PreviewRow>({
        label: 'Redeploy preview',
        success: 'Redeploy started',
        run: (row) => {
            updateLocal(row.id, { redeployedAtMs: Date.now() })
            recordEvent(row.id, {
                kind: 'redeployed',
                title: 'Redeploy started',
                detail: `Commit ${row.commit}`,
                actor: 'You',
            })
        },
    })
    const promote = useMockMutation<PreviewRow>({
        label: 'Promote to production',
        success: (_, row) => `${row.serviceName} promoted to production`,
        run: (row) => {
            updateLocal(row.id, { promotedAtMs: Date.now() })
            recordEvent(row.id, {
                kind: 'promoted',
                title: 'Promoted to production',
                detail: `Commit ${row.commit}`,
                actor: 'You',
            })
        },
    })

    return {
        extend: (row: PreviewRow, hours: number) => {
            if (row.mocked) {
                mockExtend.mutate({ row, hours })
                return
            }
            realExtend.mutate(
                { id: row.id, hours },
                {
                    onSuccess: () => {
                        recordEvent(row.id, {
                            kind: 'extended',
                            title: `Extended by ${hoursPhrase(hours)}`,
                            actor: 'You',
                        })
                    },
                }
            )
        },
        /** Awaitable, for a `ConfirmDialog`. */
        destroy: (row: PreviewRow): Promise<unknown> =>
            row.mocked ? mockDestroy.mutateAsync(row) : realDestroy.mutateAsync({ id: row.id }),
        redeploy: (row: PreviewRow) => {
            redeploy.mutate(row)
        },
        promote: (row: PreviewRow): Promise<unknown> => promote.mutateAsync(row),
        extending: mockExtend.pending || realExtend.pending,
        destroying: mockDestroy.pending || realDestroy.pending,
        redeploying: redeploy.pending,
        promoting: promote.pending,
    }
}

/** Destroys several previews (real ones) in one go and says how many failed. */
export function useDestroyPreviews() {
    return useMutationToast({
        label: 'Destroy expired previews',
        success: (count: number) =>
            `${String(count)} ${count === 1 ? 'preview' : 'previews'} destroyed`,
        mutationFn: async (ids: readonly string[]) => {
            const results = await Promise.allSettled(
                ids.map((id) =>
                    orpcClient.releases.previewDestroy({ params: { id }, body: {} })
                )
            )
            const failed = results.filter((result) => result.status === 'rejected').length
            if (failed > 0) {
                throw new Error(
                    `${String(failed)} of ${String(ids.length)} could not be destroyed. Retry to destroy the rest.`
                )
            }
            return ids.length
        },
        invalidate: [orpc.releases.key()],
    })
}

// ── detail (sample) ──────────────────────────────────────────────────────────

export function usePreviewEvents(row: PreviewRow | undefined, now: number): PreviewEvent[] {
    const stored = useStore(eventsStore)
    const rules = useStore(rulesStore)
    return useMemo(() => {
        if (row === undefined) return []
        const comment = (rules[row.projectId] ?? getRules(row.projectId)).commentOnPullRequest
        return previewEvents(row, stored[row.id] ?? [], now, comment)
    }, [row, stored, rules, now])
}

export function usePreviewResources(id: string | undefined): PreviewResources | undefined {
    return useMemo(() => (id === undefined ? undefined : previewResources(id)), [id])
}

const NO_OVERRIDES: Readonly<Record<string, string>> = {}

/** Production vs this preview; overrides typed when a preview was created by hand are included. */
export function usePreviewVariables(row: PreviewRow | undefined): PreviewVariableRow[] {
    const rules = useStore(rulesStore)
    const manual = useStore(mockPreviewsStore)
    return useMemo(() => {
        if (row === undefined) return []
        const own = manual.find((entry) => entry.id === row.id)?.overrides ?? NO_OVERRIDES
        return previewVariables(row, rules[row.projectId] ?? getRules(row.projectId), own)
    }, [row, rules, manual])
}

const MAX_LINES = 1500

/** Build output, then (while the preview is live) a runtime stream. SWAP: a real log subscription. */
export function usePreviewLogStream(row: PreviewRow | undefined) {
    const [lines, setLines] = useState<LogLine[]>([])
    const [paused, setPaused] = useState(false)
    const sequence = useRef(0)
    const id = row?.id
    const status = row?.status
    const createdAt = row?.createdAt

    useEffect(() => {
        if (row === undefined) {
            setLines([])
            return
        }
        const start = Date.parse(row.createdAt)
        sequence.current = 0
        setLines(
            buildLogLines(row).map((text, index) => ({
                id: `build-${String(index)}`,
                at: formatLogClock(start + index * 9_000),
                text,
                level: text.startsWith('error') ? ('error' as const) : ('info' as const),
            }))
        )
        // The effect is keyed on the preview and its phase, not on every field of the row.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [id, status, createdAt])

    useEffect(() => {
        if (id === undefined || status !== 'live' || paused) return undefined
        const timer = setInterval(() => {
            const at = Date.now()
            const next = sequence.current
            sequence.current += 1
            const entry = generateLogEntry(id, next, at)
            setLines((current) =>
                [
                    ...current,
                    {
                        id: `run-${String(entry.id)}`,
                        at: formatLogClock(entry.at),
                        level: entry.level,
                        text: entry.source === 'stderr' ? `[stderr] ${entry.text}` : entry.text,
                    },
                ].slice(-MAX_LINES)
            )
        }, 1400)
        return () => {
            clearInterval(timer)
        }
    }, [id, status, paused])

    return { lines, paused, setPaused }
}
