'use client'

import { Search as SearchIcon } from 'lucide-react'
import { useEffect, useMemo } from 'react'

import {
    Badge,
    Button,
    clampOffset,
    EmptyState,
    PageFrame,
    PageHeader,
    Pagination,
    Panel,
    ReadError,
    SearchInput,
    Select,
} from '@deployer/ui/dashboard'

import {
    SEARCH_KIND_FILTERS,
    SEARCH_KIND_LABELS,
    searchKindOf,
} from '@/domains/search/models'
import { useResourceSearch } from '@/domains/search/hooks'
import { useProjectGroups } from '@/domains/tree/hooks/use-project-groups'
import { AppLink } from '@/lib/nav/app-link'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'

const LIST = {
    q: param.string(),
    kind: param.oneOf(SEARCH_KIND_FILTERS, 'all'),
    project: param.string(),
    offset: param.int(0, { min: 0 }),
    limit: param.int(20, { min: 1, max: 100 }),
}

/**
 * Unified search results: the same permission-aware `GET /search` read the
 * command palette uses, with URL-held query, kind/project filters and global
 * pagination. Visibility, counts and total are the server's; the page never
 * invents rows or filters client-side.
 */
export default function SearchPage() {
    const { state, set, reset } = useUrlState(LIST, { resetKeys: ['offset'] })
    const kind = searchKindOf(state.kind)
    const projects = useProjectGroups()
    const query = useResourceSearch(state.q, {
        ...(kind === undefined ? {} : { kind }),
        ...(state.project === '' ? {} : { projectId: state.project }),
        offset: state.offset,
        limit: state.limit,
    })
    const data = query.data
    const rows = data?.items ?? []
    const total = data?.total ?? 0
    const searching = state.q.trim() !== ''

    useEffect(() => {
        if (rows.length === 0 && total > 0 && state.offset > 0) {
            set({ offset: clampOffset(state.offset, state.limit, total) })
        }
    }, [rows.length, total, state.offset, state.limit, set])

    const projectOptions = useMemo(() => {
        const known = projects.items.map((project) => ({
            value: project.id,
            label: project.name,
        }))
        if (
            state.project !== '' &&
            !known.some((option) => option.value === state.project)
        ) {
            known.push({
                value: state.project,
                label: `Project ${state.project.slice(0, 8)}`,
            })
        }
        return [{ value: 'all', label: 'All projects' }, ...known]
    }, [projects.items, state.project])

    const filtered = state.kind !== 'all' || state.project !== ''

    return (
        <PageFrame>
            <PageHeader
                title="Search"
                description="Search across projects, services, releases, databases, domains, incidents, schedules, previews, runbooks and templates. Results are limited to what this account may read."
                actions={
                    <Button
                        variant="secondary"
                        loading={query.isFetching && searching}
                        disabled={!searching}
                        onClick={() => {
                            void query.refetch()
                        }}
                    >
                        Refresh
                    </Button>
                }
            />

            <div className="flex flex-wrap items-center gap-2">
                <SearchInput
                    className="w-full sm:w-80"
                    aria-label="Search resources"
                    placeholder="Search resources"
                    value={state.q}
                    onValueChange={(q) => {
                        set({ q })
                    }}
                    debounceMs={250}
                />
                <Select
                    aria-label="Result kind"
                    className="w-44"
                    value={state.kind}
                    onValueChange={(next) => {
                        set({
                            kind:
                                SEARCH_KIND_FILTERS.find(
                                    (value) => value === next
                                ) ?? 'all',
                        })
                    }}
                    options={SEARCH_KIND_FILTERS.map((value) => ({
                        value,
                        label:
                            value === 'all'
                                ? 'All kinds'
                                : SEARCH_KIND_LABELS[value],
                    }))}
                />
                <Select
                    aria-label="Project"
                    className="w-56"
                    value={state.project === '' ? 'all' : state.project}
                    onValueChange={(next) => {
                        set({ project: next === 'all' ? '' : next })
                    }}
                    options={projectOptions}
                />
                {filtered ? (
                    <Button
                        variant="quiet"
                        size="sm"
                        onClick={() => {
                            set({ kind: 'all', project: '' })
                        }}
                    >
                        Clear filters
                    </Button>
                ) : null}
            </div>

            {!searching ? (
                <Panel title="Search" padded>
                    <EmptyState
                        icon={SearchIcon}
                        title="Search the console"
                        hint="Type a name or key above. Results include only the rows this account may already read."
                    />
                </Panel>
            ) : query.isError && data === undefined ? (
                <Panel padded>
                    <ReadError
                        what="the search results"
                        onRetry={() => {
                            void query.refetch()
                        }}
                    />
                </Panel>
            ) : query.isPending ? (
                <Panel padded>
                    <p className="text-muted-foreground text-sm">Searching…</p>
                </Panel>
            ) : rows.length === 0 ? (
                <Panel title="Search" padded>
                    <EmptyState
                        title="No results"
                        hint="Change the query or filters to search again."
                        action={
                            filtered ? (
                                <Button
                                    variant="secondary"
                                    onClick={() => {
                                        set({ kind: 'all', project: '' })
                                    }}
                                >
                                    Clear filters
                                </Button>
                            ) : (
                                <Button variant="secondary" onClick={reset}>
                                    Clear search
                                </Button>
                            )
                        }
                    />
                </Panel>
            ) : (
                <Panel
                    title="Results"
                    meta={data?.total ?? rows.length}
                    description={
                        filtered
                            ? 'Filtered matching rows this account can read.'
                            : 'Every matching row this account can read, ranked globally.'
                    }
                    padded
                >
                    <ul
                        className="divide-border divide-y"
                        aria-label="Search results"
                    >
                        {rows.map((item) => (
                            <li
                                key={`${item.kind}:${item.id}`}
                                className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                            >
                                <div className="min-w-0">
                                    <AppLink
                                        href={item.path}
                                        className="truncate font-medium hover:underline"
                                    >
                                        {item.name}
                                    </AppLink>
                                    {item.subtitle === null ? null : (
                                        <p className="text-muted-foreground truncate text-xs">
                                            {item.subtitle}
                                        </p>
                                    )}
                                </div>
                                <div className="flex shrink-0 items-center gap-2">
                                    <Badge>
                                        {SEARCH_KIND_LABELS[item.kind]}
                                    </Badge>
                                    <span className="text-muted-foreground font-mono text-xs">
                                        {item.score}
                                    </span>
                                </div>
                            </li>
                        ))}
                    </ul>
                </Panel>
            )}

            {searching && data !== undefined ? (
                <Pagination
                    offset={state.offset}
                    limit={state.limit}
                    total={total}
                    disabled={query.isFetching}
                    onOffsetChange={(offset) => {
                        set({ offset })
                    }}
                    onLimitChange={(limit) => {
                        set({ limit, offset: 0 })
                    }}
                />
            ) : null}
        </PageFrame>
    )
}
