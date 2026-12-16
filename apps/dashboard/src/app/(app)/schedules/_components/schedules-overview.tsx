'use client'

import type { ServiceScheduleListRow } from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    EmptyState,
    Field,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    Select,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { savedViewAllowedFilterKeys } from '@deployer/bff-contracts/modules/saved-views'
import { SavedViewControls } from '@/domains/saved-views/components/saved-view-controls'
import { serialiseFilters } from '@/domains/saved-views/models'
import { ScheduleRunsPanel } from '@/domains/schedules/components/schedule-runs-panel'
import {
    usePauseServiceSchedule,
    useResumeServiceSchedule,
    useRunServiceScheduleNow,
    useSchedulableServices,
    useServiceSchedules,
} from '@/domains/schedules/hooks'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'

/** The service and schedule selection live in the URL so a view is shareable. */
const OVERVIEW = {
    service: param.string(),
    schedule: param.string(),
}

function savedString(value: unknown): string {
    return typeof value === 'string' ? value : ''
}

function lastRunTone(
    row: ServiceScheduleListRow
): 'live' | 'fault' | 'motion' | 'idle' {
    switch (row.lastRun?.status) {
        case 'success':
            return 'live'
        case 'failed':
            return 'fault'
        case 'running':
        case 'queued':
            return 'motion'
        default:
            return 'idle'
    }
}

/**
 * Every service's schedules in one place: pick a service, then pause, resume
 * or run any of its schedules and inspect the selected schedule's runs.
 * Editing a schedule stays on the service's own Schedules tab.
 */
export function SchedulesOverview() {
    const { state, set } = useUrlState(OVERVIEW)
    const services = useSchedulableServices()
    const serviceOptions = (services.data?.items ?? []).map((row) => ({
        value: row.id,
        label: row.name,
    }))
    const serviceId =
        state.service !== '' ? state.service : (serviceOptions[0]?.value ?? '')

    const schedules = useServiceSchedules(serviceId)
    const rows = schedules.data?.items ?? []
    const selected = rows.find((row) => row.id === state.schedule) ?? rows[0]

    const pause = usePauseServiceSchedule(serviceId)
    const resume = useResumeServiceSchedule(serviceId)
    const runNow = useRunServiceScheduleNow(serviceId)

    return (
        <PageFrame>
            <PageHeader
                title="Schedules"
                description="Cron jobs and one-shot tasks across services, with pause, retries and run history. A paused schedule never fires until it is resumed."
            />

            <div className="space-y-4">
                <div className="flex flex-wrap items-end gap-2">
                    <div className="min-w-64 flex-1">
                        <Field label="Service">
                            <Select
                                value={serviceId}
                                onValueChange={(next) => {
                                    set({ service: next, schedule: '' })
                                }}
                                options={serviceOptions}
                                placeholder="Choose a service"
                            />
                        </Field>
                    </div>
                    <SavedViewControls
                        screen="schedules"
                        currentFilters={serialiseFilters(
                            savedViewAllowedFilterKeys.schedules,
                            {
                                service: state.service,
                                schedule: state.schedule,
                            }
                        )}
                        filtersActive={
                            state.service !== '' || state.schedule !== ''
                        }
                        onApply={(view) => {
                            const filters = view.filters
                            set({
                                service: savedString(filters.service),
                                schedule: savedString(filters.schedule),
                            })
                        }}
                    />
                </div>

                {services.isError ? (
                    <ReadError
                        what="the service list"
                        onRetry={() => void services.refetch()}
                    />
                ) : serviceId === '' ? (
                    <EmptyState
                        title="No services yet"
                        hint="Schedules belong to a service; create one first, then schedule its jobs here."
                    />
                ) : schedules.isError ? (
                    <ReadError
                        what="this service’s schedules"
                        onRetry={() => void schedules.refetch()}
                    />
                ) : schedules.isLoading ? (
                    <p className="text-muted-foreground text-sm">Loading…</p>
                ) : rows.length === 0 ? (
                    <Panel title="Schedules" padded>
                        <EmptyState
                            title="No schedules on this service"
                            hint="Open the service’s Schedules tab to create its first schedule."
                        />
                    </Panel>
                ) : (
                    <>
                        <Panel
                            title="Schedules"
                            meta={rows.length}
                            description="Select a schedule to see its runs, attempts and output."
                            padded
                        >
                            <ul className="space-y-2">
                                {rows.map((row) => (
                                    <li
                                        key={row.id}
                                        className={`border-border flex flex-wrap items-center justify-between gap-3 rounded-md border px-3 py-2 ${
                                            selected?.id === row.id
                                                ? 'bg-muted'
                                                : ''
                                        }`}
                                    >
                                        <button
                                            type="button"
                                            onClick={() => {
                                                set({ schedule: row.id })
                                            }}
                                            aria-pressed={
                                                selected?.id === row.id
                                            }
                                            className="min-w-0 text-left"
                                        >
                                            <span className="font-medium">
                                                {row.name}
                                            </span>
                                            <span className="text-muted-foreground ml-2 text-sm">
                                                {row.kind} · {row.expression} ·{' '}
                                                {row.timezone}
                                            </span>
                                            <span className="text-muted-foreground block text-xs">
                                                {row.paused
                                                    ? `Paused${row.pausedBy === null ? '' : ` by ${row.pausedBy}`}`
                                                    : row.enabled
                                                      ? row.nextRunAt === null
                                                          ? 'No next run'
                                                          : 'Next run'
                                                      : 'Disabled'}
                                                {row.paused ||
                                                !row.enabled ||
                                                row.nextRunAt ===
                                                    null ? null : (
                                                    <Time
                                                        value={row.nextRunAt}
                                                    />
                                                )}
                                            </span>
                                        </button>
                                        <span className="flex flex-wrap items-center gap-2">
                                            {row.paused ? (
                                                <Badge>Paused</Badge>
                                            ) : null}
                                            {row.lastRun === null ? (
                                                <span className="text-muted-foreground text-xs">
                                                    Never run
                                                </span>
                                            ) : (
                                                <StatusMark
                                                    tone={lastRunTone(row)}
                                                    word={row.lastRun.status}
                                                />
                                            )}
                                            {row.paused ? (
                                                <Button
                                                    size="sm"
                                                    variant="secondary"
                                                    loading={resume.isPending}
                                                    onClick={() => {
                                                        resume.mutate(row.id)
                                                    }}
                                                >
                                                    Resume
                                                </Button>
                                            ) : (
                                                <Button
                                                    size="sm"
                                                    variant="secondary"
                                                    loading={pause.isPending}
                                                    onClick={() => {
                                                        pause.mutate({
                                                            scheduleId: row.id,
                                                        })
                                                    }}
                                                >
                                                    Pause
                                                </Button>
                                            )}
                                            <Button
                                                size="sm"
                                                disabled={row.paused}
                                                title={
                                                    row.paused
                                                        ? 'Resume the schedule before running it'
                                                        : undefined
                                                }
                                                loading={runNow.isPending}
                                                onClick={() => {
                                                    runNow.mutate(row.id)
                                                }}
                                            >
                                                Run now
                                            </Button>
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        </Panel>

                        {selected === undefined ? null : (
                            <ScheduleRunsPanel
                                serviceId={serviceId}
                                schedule={selected}
                            />
                        )}
                    </>
                )}
            </div>
        </PageFrame>
    )
}
