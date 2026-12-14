'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import type { ProjectServiceRow } from '@deployer/bff-contracts'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { orpc } from '@/lib/orpc'
import { useQueries, useQuery } from '@/lib/query/tanstack'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { servicesIndexEndpoints } from './endpoints'
import { servicesIndexInvalidations } from './invalidations'

import {
    resolveRedeployEnvironment,
    type ServiceDependencyCount,
    type ServiceHealthRef,
    type ServiceReleaseRef,
    type ServicesListQuery,
} from './model'

/**
 * Data for the cross-project services list.
 *
 * The list itself is ONE server page: `services.list` filters, sorts, counts and pages with the
 * project service's own grammar, so the screen never reads every project. Per-row facts the list
 * row does not carry (branch, image, address, latest release) are read for the current page only;
 * catalog facts (owner, health, dependencies) are one request for the page's ids.
 */

const DETAIL_STALE = 30_000

export interface ServicesPage {
    items: ProjectServiceRow[]
    /** The FILTERED total, not the size of this page. */
    total: number
}

/**
 * One filtered page of the cross-project service list.
 *
 * `null` input means the screen has nothing to ask (an empty group, a group too wide to filter):
 * the read stays disabled rather than sending a filter nobody asked for. The key carries the whole
 * query, so paging back and forth reuses the page that was read.
 */
export function useServicesPage(input: ServicesListQuery | null) {
    // Manual query (exception): the key carries the screen's URL state as its input, and the
    // list is read as one page of a server-owned grammar rather than a single-procedure builder.
    return useQuery({
        queryKey: [...servicesIndexEndpoints.servicesList.key(), input],
        queryFn: async (): Promise<ServicesPage> => {
            if (input === null) {
                throw new Error('the services list page was asked for no query')
            }
            const page = await servicesIndexEndpoints.servicesList.call({
                query: input,
            })
            return {
                items: page.data,
                total: page.meta.total,
            }
        },
        enabled: input !== null,
        placeholderData: keepPreviousData,
        staleTime: DETAIL_STALE,
    })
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
    /** The newest release on the service view, whatever environment it went to. */
    latestRelease: ServiceReleaseRef | null
    /** The deployment block could not be read: the release column is not "no release yet". */
    releasesUnread: boolean
}

/**
 * Branch, image, address and latest release of the services on screen. Those live on the service
 * view, one request per service, so only the rows of the current page are asked for. The latest
 * release here is the fallback the list-level join cannot promise: when the list's release read
 * fails it is null, and this per-row read tells "no release yet" apart from "not checked".
 */
export function useServiceFacts(
    refs: readonly { key: string; projectId: string; serviceId: string }[]
): { facts: ReadonlyMap<string, ServiceFacts>; pending: boolean } {
    const results = useQueries({
        queries: refs.map((ref) => ({
            ...servicesIndexEndpoints.servicesGet.queryOptions({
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
        const latest = data.releases[0]
        facts.set(ref.key, {
            branch: data.service.branch,
            image: data.service.image,
            sourceUrl: data.service.sourceUrl,
            url: primary?.url ?? null,
            urlUnread: data.notChecked.includes('domains'),
            latestRelease:
                latest === undefined
                    ? null
                    : {
                          id: latest.id,
                          status: latest.status,
                          createdAt: latest.createdAt,
                      },
            releasesUnread: data.notChecked.includes('releases'),
        })
    })
    return { facts, pending }
}

// ── catalog facts ───────────────────────────────────────────────────────────

export interface CatalogFacts {
    owner: string | null
    health: ServiceHealthRef | null
    /** False when the probe store could not be read; `health: null` is then unknown. */
    healthChecked: boolean
    dependencies: ServiceDependencyCount | null
}

/**
 * Ownership, probe health and dependency counts for the rows on screen.
 *
 * The services list page does not carry these three facts. They are read for the CURRENT
 * PAGE only (at most 100 ids) in one request, so the table can show the columns without an
 * N-request loop.
 */
export function useCatalogFacts(refs: readonly { serviceId: string }[]): {
    facts: ReadonlyMap<string, CatalogFacts>
    pending: boolean
    unread: boolean
} {
    const ids = [...new Set(refs.map((ref) => ref.serviceId))]
    const query = useQuery({
        ...servicesIndexEndpoints.catalog.queryOptions({
            input: {
                query: {
                    serviceIds: ids,
                    limit: Math.max(ids.length, 1),
                    offset: 0,
                },
            },
        }),
        enabled: ids.length > 0,
        staleTime: 30_000,
    })
    const facts = new Map<string, CatalogFacts>()
    for (const row of query.data?.items ?? []) {
        facts.set(row.id, {
            owner: row.owner,
            health: row.health,
            healthChecked: row.healthChecked,
            dependencies: row.dependencies,
        })
    }
    return {
        facts,
        pending: ids.length > 0 && query.isPending,
        unread: query.isError,
    }
}

// ── declared dependencies ───────────────────────────────────────────────────

/** The declared dependency edges and the resolved deploy graph of one service. */
export function useServiceDependencies(serviceId: string) {
    return useQuery({
        ...servicesIndexEndpoints.dependencies.queryOptions({
            input: { params: { serviceId } },
        }),
        staleTime: 10_000,
    })
}

export function useServiceDependencyGraph(serviceId: string) {
    return useQuery({
        ...servicesIndexEndpoints.dependencyGraph.queryOptions({
            input: { params: { serviceId } },
        }),
        staleTime: 10_000,
    })
}

export function useAddServiceDependency(serviceId: string) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        servicesIndexEndpoints,
        servicesIndexInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Add dependency',
        success: 'Dependency added',
        mutationFn: (body: {
            dependsOnServiceId: string
            isRequired: boolean
        }) =>
            servicesIndexEndpoints.addDependency.call({
                params: { serviceId },
                body,
            }),
        onSuccess: enhanced.addDependency.withInvalidationOnSuccess(),
    })
}

export function useUpdateServiceDependency(serviceId: string) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        servicesIndexEndpoints,
        servicesIndexInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Update dependency',
        success: 'Dependency updated',
        mutationFn: (input: { dependencyId: string; isRequired: boolean }) =>
            servicesIndexEndpoints.updateDependency.call({
                params: {
                    serviceId,
                    dependencyId: input.dependencyId,
                },
                body: { isRequired: input.isRequired },
            }),
        onSuccess: enhanced.updateDependency.withInvalidationOnSuccess(),
    })
}

export function useRemoveServiceDependency(serviceId: string) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        servicesIndexEndpoints,
        servicesIndexInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Remove dependency',
        success: 'Dependency removed',
        mutationFn: (dependencyId: string) =>
            servicesIndexEndpoints.removeDependency.call({
                params: { serviceId, dependencyId },
            }),
        onSuccess: enhanced.removeDependency.withInvalidationOnSuccess(),
    })
}

// ── bulk actions ─────────────────────────────────────────────────────────────

export interface ServiceRef {
    projectId: string
    serviceId: string
}

/**
 * Run `work` on every item, `size` at a time. Resolves with the failure reasons; never rejects.
 * The reasons are what lets the confirm flow name a service that has nowhere to go instead of
 * reporting an anonymous count.
 */
async function runBounded<T>(
    items: readonly T[],
    work: (item: T) => Promise<unknown>,
    size = 4
): Promise<string[]> {
    const failures: string[] = []
    let next = 0
    const lane = async () => {
        while (next < items.length) {
            const item = items[next]
            next += 1
            if (item === undefined) continue
            try {
                await work(item)
            } catch (cause) {
                failures.push(
                    cause instanceof Error ? cause.message : String(cause)
                )
            }
        }
    }
    await Promise.all(
        Array.from({ length: Math.min(size, items.length) }, lane)
    )
    return failures
}

// Broad router keys for the manual bulk path only; every procedure call goes through
// `servicesIndexEndpoints`.
const AFTER_BULK = [
    orpc.services.key(),
    orpc.releases.key(),
    orpc.board.key(),
    // Group names and project flags come from the project reads the tree composes over.
    orpc.projects.key(),
] as const

function useBulk(options: {
    label: string
    done: (count: number) => string
    work: (ref: ServiceRef) => Promise<unknown>
}) {
    const queryClient = useQueryClient()
    // Composite exception: a bulk run fans out per-service calls through
    // `work` (update / environments+trigger), so there is no single
    // endpoint op to enhance. The AFTER_BULK set stays manual on both
    // paths — a partial failure changed some services, so errors refresh too.
    const refreshBulk = () => {
        for (const queryKey of AFTER_BULK)
            void queryClient.invalidateQueries({ queryKey })
    }
    return useMutationToast({
        label: options.label,
        success: (data: { count: number }) => options.done(data.count),
        mutationFn: async (refs: readonly ServiceRef[]) => {
            const failures = await runBounded(refs, options.work)
            if (failures.length > 0) {
                const named = failures.slice(0, 3).join(' ')
                throw new Error(
                    `${String(failures.length)} of ${String(refs.length)} services did not accept it: ${named}${failures.length > 3 ? ' …' : ''} The others went through; try these again from the list.`
                )
            }
            return { count: refs.length }
        },
        onSuccess: refreshBulk,
        onError: refreshBulk,
    })
}

const plural = (count: number) => (count === 1 ? 'service' : 'services')

/** Pause services across projects (same procedure as the project page's Pause). */
export function useBulkPause() {
    return useBulk({
        label: 'Pause services',
        done: (count) => `${String(count)} ${plural(count)} paused`,
        work: (ref) =>
            servicesIndexEndpoints.update.call({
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
            servicesIndexEndpoints.update.call({
                params: { serviceId: ref.serviceId },
                body: { active: true },
            }),
    })
}

/**
 * Start a release of each service on its default target (same call as
 * "Start release"). The trigger contract requires the environment id, so the
 * bulk path resolves the service's production environment, else its first active
 * stable environment, else its first active environment. A service with none fails
 * with a named reason instead of guessing.
 */
export function useBulkRedeploy() {
    return useBulk({
        label: 'Redeploy services',
        done: (count) => `${String(count)} ${plural(count)} redeploying`,
        work: async (ref) => {
            const { environments } =
                await servicesIndexEndpoints.environments.call({
                    params: { serviceId: ref.serviceId },
                })
            const target = resolveRedeployEnvironment(environments)
            if (target === null) {
                throw new Error(
                    `Service '${ref.serviceId}' has no active environment to redeploy`
                )
            }
            return servicesIndexEndpoints.releaseTrigger.call({
                serviceId: ref.serviceId,
                environmentId: target.id,
            })
        },
    })
}
