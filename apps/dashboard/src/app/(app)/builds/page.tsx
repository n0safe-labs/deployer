'use client'

import { useIsFetching, useQueryClient } from '@tanstack/react-query'
import { RefreshCw } from 'lucide-react'
import { useMemo } from 'react'

import {
    Button,
    InlineAlert,
    PageFrame,
    PageHeader,
    SegmentedControl,
    Select,
} from '@deployer/ui/dashboard'

import { savedViewAllowedFilterKeys } from '@deployer/bff-contracts/modules/saved-views'
import { useBuildProjects } from '@/domains/builds/hooks'
import {
    BUILD_STATE_OPTIONS,
    BUILD_STATE_VALUES,
    BUILD_TAB_OPTIONS,
    BUILD_TAB_VALUES,
    buildStateFilterOf,
    buildTabOf,
} from '@/domains/builds/model'
import { SavedViewControls } from '@/domains/saved-views/components/saved-view-controls'
import { serialiseFilters } from '@/domains/saved-views/models'
import { orpc } from '@/lib/orpc'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'

import { ArtifactsPanel } from './_components/artifacts/artifacts-panel'
import { AttemptsPanel } from './_components/builds/attempts-panel'
import { CapabilitiesPanel } from './_components/builds/capabilities-panel'
import { RegistryPanel } from './_components/registry/registry-panel'

const LIST = {
    tab: param.oneOf(BUILD_TAB_VALUES, 'attempts'),
    project: param.string(),
    state: param.oneOf(BUILD_STATE_VALUES, 'all'),
    repository: param.string(),
}

function savedString(value: unknown): string {
    return typeof value === 'string' ? value : ''
}

/**
 * Builds: the attempt ledger and its logs, the artifacts those builds produced,
 * the project registry they push to, and what this node can actually build.
 *
 * Every tab is a real server read. The registry always needs a project;
 * attempts and artifacts are scoped by the project filter, and the BFF allows
 * an unfiltered list only for a platform operator. Refresh is the only trigger
 * besides a filter change — no polling, no focus refetch.
 */
export default function BuildsPage() {
    const { state, set } = useUrlState(LIST)
    const projects = useBuildProjects()
    const queryClient = useQueryClient()
    const fetching = useIsFetching({ queryKey: orpc.builds.key() }) > 0
    const refresh = () => {
        void queryClient.invalidateQueries({ queryKey: orpc.builds.key() })
    }

    const projectOptions = useMemo(() => {
        const options = [
            { value: 'all', label: 'Any project' },
            ...(projects.data?.items ?? []).map((project) => ({
                value: project.id,
                label: project.archived
                    ? `${project.name} (archived)`
                    : project.name,
            })),
        ]
        if (
            state.project !== '' &&
            !(projects.data?.items ?? []).some(
                (project) => project.id === state.project
            )
        ) {
            options.push({
                value: state.project,
                label: `Project ${state.project.slice(0, 8)}`,
            })
        }
        return options
    }, [projects.data, state.project])

    return (
        <PageFrame>
            <PageHeader
                title="Builds"
                description="Builder runs and their logs, the artifacts they produced, and the project registry they push to. The project filter narrows the ledger; a platform operator can read every project."
                actions={
                    <Button
                        variant="secondary"
                        loading={fetching}
                        onClick={refresh}
                    >
                        <RefreshCw aria-hidden />
                        Refresh
                    </Button>
                }
            />

            <div className="flex flex-wrap items-center justify-between gap-3">
                <SegmentedControl
                    aria-label="Build views"
                    value={state.tab}
                    onValueChange={(tab) => {
                        const next = buildTabOf(tab)
                        if (next !== null) set({ tab: next })
                    }}
                    options={BUILD_TAB_OPTIONS}
                />
                <div className="flex flex-wrap items-center gap-2">
                    <Select
                        aria-label="Project"
                        className="w-56"
                        value={state.project === '' ? 'all' : state.project}
                        onValueChange={(next) => {
                            set({
                                project: next === 'all' ? '' : next,
                                repository: '',
                            })
                        }}
                        options={projectOptions}
                    />
                    {state.tab === 'attempts' ? (
                        <Select
                            aria-label="Build state"
                            className="w-44"
                            value={state.state}
                            onValueChange={(next) => {
                                const filter = buildStateFilterOf(next)
                                if (filter !== null) set({ state: filter })
                            }}
                            options={BUILD_STATE_OPTIONS}
                        />
                    ) : null}
                    <SavedViewControls
                        screen="builds"
                        projectId={
                            state.project === '' ? undefined : state.project
                        }
                        currentFilters={serialiseFilters(
                            savedViewAllowedFilterKeys.builds,
                            {
                                tab: state.tab,
                                project: state.project,
                                state: state.state,
                                repository: state.repository,
                            }
                        )}
                        filtersActive={
                            state.tab !== 'attempts' ||
                            state.project !== '' ||
                            state.state !== 'all' ||
                            state.repository !== ''
                        }
                        onApply={(view) => {
                            const filters = view.filters
                            const tab = buildTabOf(savedString(filters.tab))
                            const stateFilter = buildStateFilterOf(
                                savedString(filters.state)
                            )
                            set({
                                tab: tab ?? 'attempts',
                                project: savedString(filters.project),
                                state: stateFilter ?? 'all',
                                repository: savedString(filters.repository),
                            })
                        }}
                    />
                </div>
            </div>

            {projects.isError ? (
                <InlineAlert
                    tone="warn"
                    title="The project list could not be read"
                    action={
                        <Button
                            size="sm"
                            onClick={() => void projects.refetch()}
                        >
                            Try again
                        </Button>
                    }
                >
                    The project filter has no names to offer. Attempts and
                    artifacts stay unfiltered; the registry tab needs a project
                    id. This is not an empty project list.
                </InlineAlert>
            ) : null}

            {state.tab === 'attempts' ? (
                <AttemptsPanel
                    projectId={state.project === '' ? undefined : state.project}
                    stateFilter={state.state}
                />
            ) : null}

            {state.tab === 'artifacts' ? (
                <ArtifactsPanel
                    projectId={state.project === '' ? undefined : state.project}
                />
            ) : null}

            {state.tab === 'registry' ? (
                <RegistryPanel
                    projectId={state.project}
                    repository={state.repository}
                    onRepositoryChange={(repository) => {
                        set({ repository })
                    }}
                />
            ) : null}

            {state.tab === 'capabilities' ? <CapabilitiesPanel /> : null}
        </PageFrame>
    )
}
