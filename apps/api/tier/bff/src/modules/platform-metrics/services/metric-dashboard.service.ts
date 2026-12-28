import { Context, Effect } from 'effect'

import type {
    ObservabilityDashboard,
    ObservabilityDashboardCreate,
    ObservabilityDashboardPanelInput,
    ObservabilityDashboardUpdate,
} from '@deployer/bff-contracts/modules/platform-metrics'
import type { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import type { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'
import type { ServiceClients } from '@deployer/shared/server'

import { ObservabilityDashboardInvalidError } from '../errors/observability-dashboard-invalid.error'
import { ObservabilityDashboardNotFoundError } from '../errors/observability-dashboard-not-found.error'
import {
    MetricStoreRepository,
    type DashboardContentInput,
    type DashboardPanelWrite,
    type DashboardPatch,
    type RawDashboardRow,
} from '../repositories/metric-store.repository'

/**
 * Saved observability views.
 *
 * ── WHY VALIDATION LIVES HERE, NOT ONLY IN THE CONTRACT ────────────────────
 * The contract bounds one HTTP call; the service is the last gate before a row
 * is shared platform tooling. Trimming the name and rejecting a blank metric
 * here means a direct service call (a spec, a future job) cannot save a panel
 * nobody could read.
 *
 * ── WHY `isDefault` IS NOT ENFORCED HERE ───────────────────────────────────
 * Two editors may race to make their view the default. The repository clears
 * the others inside the same transaction and the partial unique index is the
 * final arbiter, so the rule lives where the write happens.
 */

export const MAX_DASHBOARD_PANELS = 12
export const MAX_DASHBOARD_NAME_CHARS = 120
export const MAX_PANEL_METRIC_CHARS = 200
export const MIN_DASHBOARD_STEP_SECONDS = 10
export const MAX_DASHBOARD_STEP_SECONDS = 3600

function invalid(reason: string): ObservabilityDashboardInvalidError {
    return new ObservabilityDashboardInvalidError({ reason })
}

/** A pure check that reports its refusal as a value, never as a thrown defect. */
type Checked<A> =
    | { readonly ok: true; readonly value: A }
    | { readonly ok: false; readonly error: ObservabilityDashboardInvalidError }

function checked<A>(check: () => A): Checked<A> {
    try {
        return { ok: true, value: check() }
    } catch (error) {
        return {
            ok: false,
            error:
                error instanceof ObservabilityDashboardInvalidError
                    ? error
                    : invalid('the dashboard is not valid'),
        }
    }
}

function toDashboard(row: RawDashboardRow): ObservabilityDashboard {
    return {
        id: row.id,
        name: row.name,
        description: row.description,
        timeRangeSeconds: row.timeRangeSeconds,
        stepSeconds: row.stepSeconds,
        isDefault: row.isDefault,
        panels: row.panels.map((panel) => ({
            id: panel.id,
            title: panel.title,
            kind: panel.kind,
            metric: panel.metric,
            serviceId: panel.serviceId,
            aggregation: panel.aggregation,
            stepSeconds: panel.stepSeconds,
            position: panel.position,
            options: panel.options,
        })),
        createdBy: row.createdBy,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

function nameOf(raw: string): string {
    const name = raw.trim()
    if (name.length === 0) throw invalid('a dashboard needs a name')
    if (name.length > MAX_DASHBOARD_NAME_CHARS) {
        throw invalid(
            `a dashboard name is at most ${String(MAX_DASHBOARD_NAME_CHARS)} characters`
        )
    }
    return name
}

function stepOf(stepSeconds: number): number {
    if (!Number.isInteger(stepSeconds)) {
        throw invalid('a panel step must be whole seconds')
    }
    if (
        stepSeconds < MIN_DASHBOARD_STEP_SECONDS ||
        stepSeconds > MAX_DASHBOARD_STEP_SECONDS
    ) {
        throw invalid(
            `a step is between ${String(MIN_DASHBOARD_STEP_SECONDS)} and ${String(MAX_DASHBOARD_STEP_SECONDS)} seconds`
        )
    }
    return stepSeconds
}

function panelStepsOf(stepSeconds: number | null): number | null {
    return stepSeconds === null ? null : stepOf(stepSeconds)
}

function panelsOf(
    panels: readonly ObservabilityDashboardPanelInput[]
): DashboardPanelWrite[] {
    if (panels.length > MAX_DASHBOARD_PANELS) {
        throw invalid(
            `a dashboard has at most ${String(MAX_DASHBOARD_PANELS)} panels`
        )
    }
    return panels.map((panel, index) => {
        const metric = panel.metric.trim()
        if (metric.length === 0) {
            throw invalid('a panel needs a metric')
        }
        if (metric.length > MAX_PANEL_METRIC_CHARS) {
            throw invalid(
                `a metric name is at most ${String(MAX_PANEL_METRIC_CHARS)} characters`
            )
        }
        return {
            title: panel.title.trim() || metric,
            kind: panel.kind,
            metric,
            serviceId: panel.serviceId,
            aggregation: panel.aggregation,
            stepSeconds: panelStepsOf(panel.stepSeconds),
            // The array's order is the reading order; `position` follows it.
            position: index,
            options: panel.options,
        }
    })
}

class MetricDashboardServiceImpl implements MetricDashboardServiceShape {
    list(): ReturnType<MetricDashboardServiceShape['list']> {
        return Effect.gen(function* () {
            const repository = yield* MetricStoreRepository
            const rows = yield* repository.listDashboards()
            return rows.map(toDashboard)
        })
    }

    create(
        input: ObservabilityDashboardCreate,
        createdBy: string | null
    ): ReturnType<MetricDashboardServiceShape['create']> {
        return Effect.gen(function* () {
            const repository = yield* MetricStoreRepository
            const content = checked((): DashboardContentInput => ({
                name: nameOf(input.name),
                description: input.description,
                timeRangeSeconds: input.timeRangeSeconds,
                stepSeconds: stepOf(input.stepSeconds),
                isDefault: input.isDefault,
                createdBy,
            }))
            if (!content.ok) return yield* content.error
            const panels = checked(() => panelsOf(input.panels))
            if (!panels.ok) return yield* panels.error
            const row = yield* repository.createDashboard(
                content.value,
                panels.value
            )
            return toDashboard(row)
        })
    }

    update(
        id: string,
        input: ObservabilityDashboardUpdate
    ): ReturnType<MetricDashboardServiceShape['update']> {
        return Effect.gen(function* () {
            const repository = yield* MetricStoreRepository
            const patch = checked((): DashboardPatch => {
                const next: {
                    name?: string
                    description?: string | null
                    timeRangeSeconds?: number
                    stepSeconds?: number
                    isDefault?: boolean
                } = {}
                if (input.name !== undefined) next.name = nameOf(input.name)
                if (input.description !== undefined) {
                    next.description = input.description
                }
                if (input.timeRangeSeconds !== undefined) {
                    next.timeRangeSeconds = input.timeRangeSeconds
                }
                if (input.stepSeconds !== undefined) {
                    next.stepSeconds = stepOf(input.stepSeconds)
                }
                if (input.isDefault !== undefined) {
                    next.isDefault = input.isDefault
                }
                return next
            })
            if (!patch.ok) return yield* patch.error
            const panelsInput = input.panels
            const panels =
                panelsInput === undefined
                    ? undefined
                    : checked(() => panelsOf(panelsInput))
            if (panels !== undefined && !panels.ok) {
                return yield* panels.error
            }
            const row = yield* repository.updateDashboard(
                id,
                patch.value,
                panels === undefined ? undefined : panels.value
            )
            if (row === null) {
                return yield* new ObservabilityDashboardNotFoundError({ id })
            }
            return toDashboard(row)
        })
    }

    delete(id: string): ReturnType<MetricDashboardServiceShape['delete']> {
        return Effect.gen(function* () {
            const repository = yield* MetricStoreRepository
            const deleted = yield* repository.deleteDashboard(id)
            if (!deleted) {
                return yield* new ObservabilityDashboardNotFoundError({ id })
            }
            return { deleted: true as const }
        })
    }
}

export type MetricDashboardServiceShape = {
    readonly list: () => Effect.Effect<
        readonly ObservabilityDashboard[],
        StorageFailure,
        MetricStoreRepository | ServiceClients | PlatformSecret
    >
    readonly create: (
        input: ObservabilityDashboardCreate,
        createdBy: string | null
    ) => Effect.Effect<
        ObservabilityDashboard,
        StorageFailure | ObservabilityDashboardInvalidError,
        MetricStoreRepository | ServiceClients | PlatformSecret
    >
    readonly update: (
        id: string,
        input: ObservabilityDashboardUpdate
    ) => Effect.Effect<
        ObservabilityDashboard,
        | StorageFailure
        | ObservabilityDashboardInvalidError
        | ObservabilityDashboardNotFoundError,
        MetricStoreRepository | ServiceClients | PlatformSecret
    >
    readonly delete: (
        id: string
    ) => Effect.Effect<
        { readonly deleted: true },
        StorageFailure | ObservabilityDashboardNotFoundError,
        MetricStoreRepository | ServiceClients | PlatformSecret
    >
}

export class MetricDashboardService extends Context.Service<
    MetricDashboardService,
    MetricDashboardServiceShape
>()('bff/MetricDashboardService') {
    static readonly live = MetricDashboardServiceImpl
}
