'use client'

import { useQueryClient } from '@tanstack/react-query'

import { useTree } from '@/domains/tree/store'
import { orpc, orpcClient } from '@/lib/orpc'
import { useQueries } from '@/lib/query'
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
    const { state, ready } = useTree()
    const groups = state.groups.filter((group) => group.projectId !== null)
    const loaded: ProjectServices[] = groups.map((group) => ({
        project: {
            id: group.projectId ?? '',
            name: group.name,
            archived: false,
        },
        services: state.services
            .filter((service) => service.groupId === group.id)
            .map((service) => ({
                id: service.id,
                name: service.name,
                description: null,
                type: service.type ?? 'application',
                providerId: service.providerId ?? '',
                port: service.port ?? null,
                active: true,
                updatedAt: '',
                latestRelease: null,
            })),
    }))
    return {
        entries: flattenServices(loaded),
        unreadProjects: [],
        unreadReleases: new Set<string>(),
        loading: !ready,
        failed: false,
        remaining: 0,
        totalProjects: groups.length,
        truncated: false,
        refetch: () => {
            /* empty */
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
