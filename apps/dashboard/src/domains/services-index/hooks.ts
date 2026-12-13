'use client'

import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'

import type { ProjectServiceRow, ProjectSummary } from '@deployer/bff-contracts'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { orpc } from '@/lib/orpc'
import { useQueries, useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { servicesIndexEndpoints } from './endpoints'
import { servicesIndexInvalidations } from './invalidations'

import {
    flattenServices,
    resolveRedeployEnvironment,
    type ProjectServices,
    type ServiceDependencyCount,
    type ServiceEntry,
    type ServiceHealthRef,
    type ServiceReleaseRef,
    type ServiceSource,
} from './model'

/**
 * Data for the cross-project services list.
 *
 * REAL: no server read returns every row this table needs. `services.list` has no project id and
 * carries a null latest release unless the BFF joins it; `services.catalog` has the project id but
 * no latest release. The list therefore reads every project page (`projects.list`, paginated past
 * 100) and each project's services page (`projects.get`, which carries up to 100 services with
 * their latest release). A project with more services is completed page by page through
 * `services.list` filtered by project id — that read now fills `latestRelease` too.
 *
 * No cap is silent: a page that fails after the first is named in `unread`, and a read that hits
 * the page safety bound is reported as truncated instead of drawing a short list as complete.
 *
 * CONCURRENCY: details are requested in waves; the next wave starts when the current one has
 * settled, so a workspace with 80 projects never fires 80 requests at once.
 */

const PROJECT_PAGE = 100
const SERVICE_PAGE = 100
/** Safety bound per paginated read: 100 pages of 100 rows is far past a real workspace. */
const MAX_PAGES = 100
const DETAIL_WAVE = 8
const DETAIL_STALE = 30_000

interface PageRead<T> {
    items: T[]
    total: number
    /** The offset of the page that failed and stopped the read; null when every page answered. */
    failedAt: number | null
    /** The safety bound stopped the read before `total`. */
    truncated: boolean
}

/**
 * Read a paginated list page by page until `total`, with a safety bound. A first-page failure
 * throws (there is nothing to show); a later failure returns the pages already read and names the
 * offset, so the screen can say which part is unknown instead of showing a complete-looking list.
 */
async function readAllPages<T>(
    limit: number,
    read: (
        offset: number,
        limit: number
    ) => Promise<{ items: T[]; total: number }>
): Promise<PageRead<T>> {
    const items: T[] = []
    let total = 0
    for (let page = 0; page < MAX_PAGES; page++) {
        let result: { items: T[]; total: number }
        try {
            result = await read(items.length, limit)
        } catch (cause) {
            if (items.length === 0) {
                throw cause instanceof Error ? cause : new Error(String(cause))
            }
            return {
                items,
                total: Math.max(total, items.length),
                failedAt: items.length,
                truncated: false,
            }
        }
        items.push(...result.items)
        total = result.total
        if (items.length >= total) {
            return { items, total, failedAt: null, truncated: false }
        }
        if (result.items.length === 0) {
            // The server answered an empty page before its own total: say the rest is unread.
            return { items, total, failedAt: null, truncated: true }
        }
    }
    return { items, total, failedAt: null, truncated: true }
}

function toServiceSource(row: ProjectServiceRow): ServiceSource {
    return {
        id: row.id,
        name: row.name,
        description: row.description,
        type: row.type,
        providerId: row.providerId,
        active: row.active,
        port: row.port,
        updatedAt: row.updatedAt,
        latestRelease: row.latestRelease,
    }
}

interface ProjectRead {
    services: ServiceSource[]
    /** The detail's service block did not answer. */
    servicesUnread: boolean
    /** The paginated read stopped at this offset after an error; null when it finished. */
    servicesFailedAt: number | null
    /** The paginated read hit the safety bound before the project's total. */
    servicesTruncated: boolean
}

/** How many services the project summary says it has; the detail page caps at 100. */
function expectedServices(project: ProjectSummary): number {
    return project.services
}

async function readProject(project: ProjectSummary): Promise<ProjectRead> {
    const detail = await servicesIndexEndpoints.projectsGet.call({
        params: { projectId: project.id },
    })
    const detailServices = detail.services.map(toServiceSource)
    const servicesUnread = detail.notChecked.includes('services')
    if (detail.services.length >= expectedServices(project)) {
        return {
            services: detailServices,
            servicesUnread,
            servicesFailedAt: null,
            servicesTruncated: false,
        }
    }

    // A project above the detail page's 100-service cap: page through the service list, which
    // the BFF joins with each row's latest release. Read from the start so the pages and the
    // detail rows cannot disagree about their order.
    let read: PageRead<ProjectServiceRow>
    try {
        read = await readAllPages(SERVICE_PAGE, (offset, limit) =>
            servicesIndexEndpoints.servicesList
                .call({
                    query: {
                        limit,
                        offset,
                        filter: {
                            projectId: {
                                operator: 'eq' as const,
                                value: project.id,
                            },
                        },
                    },
                })
                .then((page) => ({ items: page.data, total: page.meta.total }))
        )
    } catch {
        return {
            services: detailServices,
            // Some rows are known (the detail page), the rest are not: never complete.
            servicesUnread: true,
            servicesFailedAt:
                detailServices.length > 0 ? detailServices.length : null,
            servicesTruncated: false,
        }
    }
    return {
        services: read.items.map(toServiceSource),
        // The list read is authoritative for the services; the detail block's failure no longer
        // matters once this read answered. A partial or truncated read is named separately.
        servicesUnread: false,
        servicesFailedAt:
            read.failedAt !== null && read.failedAt > 0 ? read.failedAt : null,
        servicesTruncated: read.truncated,
    }
}

export interface AllServices {
    entries: ServiceEntry[]
    /** Sources that could not be read, in the screen's words; never drawn as complete. */
    unread: string[]
    /** The projects list itself is loading for the first time. */
    loading: boolean
    /** The projects list failed and there is nothing to show. */
    failed: boolean
    /** Projects whose services are still being read. */
    remaining: number
    totalProjects: number
    /** The project list hit the page safety bound before its total. */
    truncatedProjects: boolean
    /** At least one project's service pages hit the page safety bound. */
    truncatedServices: boolean
    refetch: () => void
}

export function useAllServices(): AllServices {
    const queryClient = useQueryClient()
    // Manual query (exception): the list is a paginated composition across
    // projects, not one procedure read, so it keeps its suffixed key and
    // hand-rolled `queryFn` over the aliased endpoint calls.
    const projectsQuery = useQuery({
        queryKey: [
            ...servicesIndexEndpoints.projectsList.key(),
            'services-index',
        ],
        queryFn: () =>
            readAllPages(PROJECT_PAGE, (offset, limit) =>
                servicesIndexEndpoints.projectsList
                    .call({ query: { limit, offset } })
                    .then((page) => ({
                        items: page.items,
                        total: page.total,
                    }))
            ),
        staleTime: DETAIL_STALE,
    })
    const projectRead = projectsQuery.data
    const projects = projectRead?.items ?? []
    // The high-water mark of detail requests that were ever started. A wave is never closed
    // again, so a background refetch of an earlier wave cannot abort a later one.
    const [released, setReleased] = useState(DETAIL_WAVE)
    const details = useQueries({
        queries: projects.map((project, index) => ({
            queryKey: [
                ...servicesIndexEndpoints.projectsGet.key(),
                'services-index',
                project.id,
            ],
            queryFn: () => readProject(project),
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
    const unread: string[] = []
    let remaining = 0
    let truncatedServices = false
    if (projectRead !== undefined && projectRead.failedAt !== null) {
        unread.push(`the projects after ${String(projectRead.failedAt)}`)
    }
    projects.forEach((project, index) => {
        const detail = details[index]
        if (detail?.data === undefined) {
            if (detail?.isError === true) {
                // The project answered with an error: its services are unknown, not "none".
                unread.push(`the services of ${project.name}`)
                return
            }
            // Queued or in flight: this is what "still reading" counts.
            remaining += 1
            return
        }
        const read = detail.data
        if (read.servicesFailedAt !== null) {
            unread.push(
                `the services of ${project.name} after ${String(read.servicesFailedAt)}`
            )
        } else if (read.servicesUnread) {
            unread.push(`the services of ${project.name}`)
        }
        if (read.servicesTruncated) truncatedServices = true
        loaded.push({
            project: {
                id: project.id,
                name: project.name,
                archived: project.archived,
            },
            services: read.services,
        })
    })

    return {
        entries: flattenServices(loaded),
        unread,
        loading: projectsQuery.isPending,
        failed: projectsQuery.isError && projectsQuery.data === undefined,
        remaining,
        totalProjects: projects.length,
        truncatedProjects: projectRead?.truncated === true,
        truncatedServices,
        refetch: () => {
            void queryClient.invalidateQueries({
                queryKey: orpc.projects.key(),
            })
            void queryClient.invalidateQueries({
                queryKey: orpc.services.key(),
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
 * The services list fans out project details for the whole catalog; these three facts
 * are not in that payload. They are read for the CURRENT PAGE only (at most 100 ids)
 * in one request, so the table can show the columns without an N-request loop.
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

// Broad router keys for the manual paths only (bulk success/error above and
// `useAllServices.refetch` below); every procedure call goes through
// `servicesIndexEndpoints`.
const AFTER_BULK = [
    orpc.services.key(),
    orpc.releases.key(),
    orpc.board.key(),
    // The list rows come from project/service reads, so their group names and archived flags
    // must refresh alongside the service itself.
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
