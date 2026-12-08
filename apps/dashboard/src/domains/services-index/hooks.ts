'use client'

import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'

import { orpc, orpcClient } from '@/lib/orpc'
import { useQueries, useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/use-mutation-toast'

import {
    flattenServices,
    type ProjectServices,
    type ServiceEntry,
} from './model'

/**
 * Data for the cross-project services list.
 *
 * REAL: there is no "all services" procedure, so the list is built from the real reads that
 * exist. The projects list gives every project (one request, up to 100), and each project's
 * detail view gives its services and their latest release. A project's detail is the same query
 * the project page uses, so opening a project afterwards is instant.
 *
 * CONCURRENCY: details are requested in waves; the next wave starts when the current one has
 * settled, so a workspace with 80 projects never fires 80 requests at once.
 */

/** How many projects the one list request returns (`projectListQuerySchema` caps it at 100). */
const PROJECT_PAGE = 100

/** Detail requests in flight at once: the next wave opens when this one has settled. */
const DETAIL_WAVE = 8

const DETAIL_STALE = 30_000

export interface AllServices {
    entries: ServiceEntry[]
    /** Projects the list could not read the services of (the request failed or the service did not answer). */
    unreadProjects: string[]
    /** Projects whose latest releases did not answer: their release column is "not checked". */
    unreadReleases: Set<string>
    /** The projects list itself is loading for the first time. */
    loading: boolean
    /** The projects list failed and there is nothing to show. */
    failed: boolean
    /** Projects whose services are still being read. */
    remaining: number
    totalProjects: number
    /** More projects exist than the one request returns. */
    truncated: boolean
    refetch: () => void
}

export function useAllServices(): AllServices {
    const queryClient = useQueryClient()
    const projectsQuery = useQuery({
        ...orpc.projects.list.queryOptions({
            input: { query: { limit: PROJECT_PAGE, offset: 0 } },
        }),
        staleTime: DETAIL_STALE,
    })
    const projects = projectsQuery.data?.items ?? []
    // The high-water mark of detail requests that were ever started. A wave is never closed
    // again, so a background refetch of an earlier wave cannot abort a later one.
    const [released, setReleased] = useState(DETAIL_WAVE)
    const details = useQueries({
        queries: projects.map((project, index) => ({
            ...orpc.projects.get.queryOptions({
                input: { params: { projectId: project.id } },
            }),
            staleTime: DETAIL_STALE,
            enabled: index < released,
        })),
    })
    const waveBusy = details
        .slice(0, Math.min(released, details.length))
        .some((detail) => detail.isPending || detail.isFetching)

    useEffect(() => {
        if (released >= projects.length || waveBusy) return
        // eslint-disable-next-line react-hooks/set-state-in-effect -- the next wave opens once the current one has settled; the state is the high-water mark, not a value derived from this render
        setReleased((current) =>
            Math.min(current + DETAIL_WAVE, projects.length)
        )
    }, [projects.length, released, waveBusy])

    const loaded: ProjectServices[] = []
    const unreadProjects: string[] = []
    const unreadReleases = new Set<string>()
    let remaining = 0
    projects.forEach((project, index) => {
        const detail = details[index]
        if (detail?.data === undefined) {
            if (detail?.isError === true) {
                // The project answered with an error: its services and its releases are both
                // unknown, not "none". Say so instead of drawing an empty row.
                unreadProjects.push(project.name)
                unreadReleases.add(project.id)
                return
            }
            // Queued or in flight: this is what "still reading" counts.
            remaining += 1
            return
        }
        const data = detail.data
        if (data.notChecked.includes('services'))
            unreadProjects.push(project.name)
        if (data.notChecked.includes('releases')) unreadReleases.add(project.id)
        loaded.push({
            project: {
                id: data.project.id,
                name: data.project.name,
                archived: data.project.archived,
            },
            services: data.services.map((service) => ({
                id: service.id,
                name: service.name,
                description: service.description,
                type: service.type,
                providerId: service.providerId,
                port: service.port,
                active: service.active,
                updatedAt: service.updatedAt,
                latestRelease: service.latestRelease,
            })),
        })
    })

    return {
        entries: flattenServices(loaded),
        unreadProjects,
        unreadReleases,
        loading: projectsQuery.isPending,
        failed: projectsQuery.isError && projectsQuery.data === undefined,
        remaining,
        totalProjects: projects.length,
        truncated:
            projectsQuery.data !== undefined &&
            projectsQuery.data.total > projectsQuery.data.items.length,
        refetch: () => {
            void queryClient.invalidateQueries({
                queryKey: orpc.projects.key(),
            })
        },
    }
}

export interface ServiceFacts {
    /** Git branch, when the service builds from a repository. */
    branch: string | null
    image: string | null
    sourceUrl: string | null
    /** The primary address, or the first one. */
    url: string | null
    /** Addresses could not be read. */
    urlUnread: boolean
}

/**
 * Branch, image and address of the services on screen. Those live on the service view, one
 * request per service, so only the rows of the current page are asked for.
 */
export function useServiceFacts(
    refs: readonly { key: string; projectId: string; serviceId: string }[]
): { facts: ReadonlyMap<string, ServiceFacts>; pending: boolean } {
    const results = useQueries({
        queries: refs.map((ref) => ({
            ...orpc.services.get.queryOptions({
                input: { params: { serviceId: ref.serviceId } },
            }),
            staleTime: 30_000,
        })),
    })
    const facts = new Map<string, ServiceFacts>()
    let pending = false
    refs.forEach((ref, index) => {
        const result = results[index]
        const data = result?.data
        if (data === undefined) {
            if (result?.isPending === true) pending = true
            return
        }
        const primary =
            data.domains.find((domain) => domain.primary) ?? data.domains[0]
        facts.set(ref.key, {
            branch: data.service.branch,
            image: data.service.image,
            sourceUrl: data.service.sourceUrl,
            url: primary?.url ?? null,
            urlUnread: data.notChecked.includes('domains'),
        })
    })
    return { facts, pending }
}

// ── bulk actions ─────────────────────────────────────────────────────────────

export interface ServiceRef {
    projectId: string
    serviceId: string
}

/** Run `work` on every item, `size` at a time. Resolves with how many failed; never rejects. */
async function runBounded<T>(
    items: readonly T[],
    work: (item: T) => Promise<unknown>,
    size = 4
): Promise<number> {
    let failed = 0
    let next = 0
    const lane = async () => {
        while (next < items.length) {
            const item = items[next]
            next += 1
            if (item === undefined) continue
            try {
                await work(item)
            } catch {
                failed += 1
            }
        }
    }
    await Promise.all(
        Array.from({ length: Math.min(size, items.length) }, lane)
    )
    return failed
}

const AFTER_BULK = [
    orpc.services.key(),
    orpc.releases.key(),
    orpc.board.key(),
] as const

function useBulk(options: {
    label: string
    done: (count: number) => string
    work: (ref: ServiceRef) => Promise<unknown>
}) {
    const queryClient = useQueryClient()
    return useMutationToast({
        label: options.label,
        success: (data: { count: number }) => options.done(data.count),
        mutationFn: async (refs: readonly ServiceRef[]) => {
            const failed = await runBounded(refs, options.work)
            if (failed > 0) {
                throw new Error(
                    `${String(failed)} of ${String(refs.length)} services did not accept it. The others went through; try these again from the list.`
                )
            }
            return { count: refs.length }
        },
        invalidate: AFTER_BULK,
        // A partial failure still changed some services: refresh either way.
        onError: () => {
            for (const queryKey of AFTER_BULK)
                void queryClient.invalidateQueries({ queryKey })
        },
    })
}

const plural = (count: number) => (count === 1 ? 'service' : 'services')

/** Pause services across projects (same procedure as the project page's Pause). */
export function useBulkPause() {
    return useBulk({
        label: 'Pause services',
        done: (count) => `${String(count)} ${plural(count)} paused`,
        work: (ref) =>
            orpcClient.services.update({
                params: { serviceId: ref.serviceId },
                body: { active: false },
            }),
    })
}

/** Resume services across projects. */
export function useBulkResume() {
    return useBulk({
        label: 'Resume services',
        done: (count) => `${String(count)} ${plural(count)} resumed`,
        work: (ref) =>
            orpcClient.services.update({
                params: { serviceId: ref.serviceId },
                body: { active: true },
            }),
    })
}

/** Start a release of each service on its default target (same call as "Start release"). */
export function useBulkRedeploy() {
    return useBulk({
        label: 'Redeploy services',
        done: (count) => `${String(count)} ${plural(count)} redeploying`,
        work: (ref) =>
            orpcClient.releases.trigger({ serviceId: ref.serviceId }),
    })
}
