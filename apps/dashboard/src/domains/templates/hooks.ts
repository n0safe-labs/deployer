'use client'

import { keepPreviousData } from '@tanstack/react-query'

import type { TemplateListInput } from '@deployer/bff-contracts'

import { orpc } from '@/lib/orpc'
import { useQuery } from '@/lib/query'

import { toTemplateEntry } from './model'

/**
 * Only the installable catalogue is offered: an `app` or `database` template creates a
 * service, while the other kinds (provider, build, deploy, route, preview, dependency)
 * configure an existing one and cannot be launched on their own. An inactive row is a
 * catalogue draft or a retired version, not a starter.
 */
const CATALOGUE_QUERY = {
    limit: 100,
    offset: 0,
    sortBy: 'name',
    sortDirection: 'asc',
    filter: {
        kind: { operator: 'in', value: ['app', 'database'] },
        status: { operator: 'eq', value: 'active' },
    },
} satisfies TemplateListInput

/**
 * The selectable templates, read from the project service through the BFF.
 *
 * The query returns whole stored rows; `select` maps them to the launch shape once per
 * response and drops rows that are not installable or whose config no longer matches.
 */
export function useTemplates() {
    return useQuery({
        ...orpc.template.list.queryOptions({
            input: { query: CATALOGUE_QUERY },
        }),
        select: (answer) =>
            answer.data.flatMap((row) => {
                const entry = toTemplateEntry(row)
                return entry === null ? [] : [entry]
            }),
        placeholderData: keepPreviousData,
    })
}
