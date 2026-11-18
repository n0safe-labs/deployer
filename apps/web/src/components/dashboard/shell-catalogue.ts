'use client'

import { useMemo } from 'react'

import { useProjectList } from '@/domains/project/hooks'
import { useServiceList } from '@/domains/service/hooks'

/**
 * The shell's ONE list read.
 *
 * Every dashboard route mounts the rail tree and the breadcrumb trail, and both
 * resolve the same handful of names. One page of each entity — under the SAME
 * query key for both consumers — is 40 rows total for the whole shell, inside the
 * `wave-4/40` layout budget (≤50 rows for anything read above a route's
 * `children`). An entity deeper than the first page is a point read
 * (`useProject` / `useService`), never a wider window.
 *
 * The palette adds nothing here: its body (and its queries) mounts with the
 * dialog, so a closed palette reads zero rows.
 */
export const SHELL_PAGE_LIMIT = 20

export interface ShellProject {
    id: string
    name: string
}

export interface ShellService extends ShellProject {
    projectId?: string
    parentId?: string | null
}

export interface ShellCatalogue {
    projects: readonly ShellProject[]
    services: readonly ShellService[]
    /** The real total, so a capped list is never mistaken for the inventory. */
    projectTotal: number
    isPending: boolean
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null
}

function readText(row: Record<string, unknown>, key: string): string | null {
    const value = row[key]
    return typeof value === 'string' && value.length > 0 ? value : null
}

/** `{ data: [...] }` from a list endpoint, narrowed without trusting the wire. */
function readRows(payload: unknown): Record<string, unknown>[] {
    if (!isRecord(payload) || !Array.isArray(payload.data)) return []
    return payload.data.filter(isRecord)
}

/** `meta.total` when the endpoint returned it. */
function readTotal(payload: unknown): number | undefined {
    if (!isRecord(payload) || !isRecord(payload.meta)) return undefined
    const total = payload.meta.total
    return typeof total === 'number' ? total : undefined
}

/** A single row's `name`, for the point reads the trail performs. */
export function readName(payload: unknown): string | undefined {
    if (!isRecord(payload)) return undefined
    return readText(payload, 'name') ?? undefined
}

export function useShellCatalogue(): ShellCatalogue {
    const projectsQuery = useProjectList({
        query: { limit: SHELL_PAGE_LIMIT, offset: 0 },
    })
    const servicesQuery = useServiceList({
        query: { limit: SHELL_PAGE_LIMIT, offset: 0 },
    })

    const projects = useMemo<ShellProject[]>(
        () =>
            readRows(projectsQuery.data).flatMap((row) => {
                const id = readText(row, 'id')
                if (id === null) return []
                return [{ id, name: readText(row, 'name') ?? id }]
            }),
        [projectsQuery.data]
    )

    const services = useMemo<ShellService[]>(
        () =>
            readRows(servicesQuery.data).flatMap((row) => {
                const id = readText(row, 'id')
                if (id === null) return []
                const parentId =
                    readText(row, 'parentId') ?? readText(row, 'parent_id')
                return [
                    {
                        id,
                        name: readText(row, 'name') ?? id,
                        projectId:
                            readText(row, 'projectId') ??
                            readText(row, 'project_id') ??
                            undefined,
                        parentId,
                    },
                ]
            }),
        [servicesQuery.data]
    )

    return {
        projects,
        services,
        projectTotal: readTotal(projectsQuery.data) ?? projects.length,
        isPending: projectsQuery.isPending,
    }
}
