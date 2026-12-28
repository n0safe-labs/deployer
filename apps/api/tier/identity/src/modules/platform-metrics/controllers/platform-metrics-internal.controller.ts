import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { identityInternalContract } from '@deployer/identity-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireSystemActor } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { MetricStoreRepository } from '../repositories/metric-store.repository'

const DELEGATED_REASON =
    'identity owns metric_samples, metric_rollups, metric_ingest_state, observability_dashboards and observability_dashboard_panels; the BFF verified its caller and delegates these platform-metrics reads and writes'

@Controller()
export class PlatformMetricsInternalController {
    @Implement(identityInternalContract.insertMetricSamples)
    insertMetricSamples() {
        return procedure(identityInternalContract.insertMetricSamples)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* MetricStoreRepository
                return {
                    inserted: yield* repository.insertSamples(input.samples),
                }
            })
    }

    @Implement(identityInternalContract.queryRawMetricSeries)
    queryRawMetricSeries() {
        return procedure(identityInternalContract.queryRawMetricSeries)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* MetricStoreRepository
                return {
                    buckets: [...(yield* repository.queryRawSeries(input))],
                }
            })
    }

    @Implement(identityInternalContract.queryRollupMetricSeries)
    queryRollupMetricSeries() {
        return procedure(identityInternalContract.queryRollupMetricSeries)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* MetricStoreRepository
                return {
                    buckets: [...(yield* repository.queryRollupSeries(input))],
                }
            })
    }

    @Implement(identityInternalContract.oldestMetricSampleAt)
    oldestMetricSampleAt() {
        return procedure(identityInternalContract.oldestMetricSampleAt)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const repository = yield* MetricStoreRepository
                return { at: yield* repository.oldestSampleAt() }
            })
    }

    @Implement(identityInternalContract.newestMetricSampleAt)
    newestMetricSampleAt() {
        return procedure(identityInternalContract.newestMetricSampleAt)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const repository = yield* MetricStoreRepository
                return { at: yield* repository.newestSampleAt() }
            })
    }

    @Implement(identityInternalContract.oldestMetricRollupAt)
    oldestMetricRollupAt() {
        return procedure(identityInternalContract.oldestMetricRollupAt)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const repository = yield* MetricStoreRepository
                return { at: yield* repository.oldestRollupAt() }
            })
    }

    @Implement(identityInternalContract.listMetricCatalog)
    listMetricCatalog() {
        return procedure(identityInternalContract.listMetricCatalog)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const repository = yield* MetricStoreRepository
                return {
                    entries: [...(yield* repository.listCatalog())],
                }
            })
    }

    @Implement(identityInternalContract.upsertMetricRollups)
    upsertMetricRollups() {
        return procedure(identityInternalContract.upsertMetricRollups)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* MetricStoreRepository
                yield* repository.upsertRollups(input)
                return { ok: true as const }
            })
    }

    @Implement(identityInternalContract.pruneMetricSamples)
    pruneMetricSamples() {
        return procedure(identityInternalContract.pruneMetricSamples)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* MetricStoreRepository
                yield* repository.pruneSamples(input.before)
                return { ok: true as const }
            })
    }

    @Implement(identityInternalContract.pruneMetricRollups)
    pruneMetricRollups() {
        return procedure(identityInternalContract.pruneMetricRollups)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* MetricStoreRepository
                yield* repository.pruneRollups(input.before)
                return { ok: true as const }
            })
    }

    @Implement(identityInternalContract.readMetricIngestState)
    readMetricIngestState() {
        return procedure(identityInternalContract.readMetricIngestState)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const repository = yield* MetricStoreRepository
                return { state: yield* repository.readIngestState() }
            })
    }

    @Implement(identityInternalContract.claimMetricIngestLease)
    claimMetricIngestLease() {
        return procedure(identityInternalContract.claimMetricIngestLease)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* MetricStoreRepository
                return {
                    claimed: yield* repository.claimIngestLease(
                        input.owner,
                        input.ttlMs
                    ),
                }
            })
    }

    @Implement(identityInternalContract.finishMetricIngest)
    finishMetricIngest() {
        return procedure(identityInternalContract.finishMetricIngest)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* MetricStoreRepository
                yield* repository.finishIngest(input)
                return { ok: true as const }
            })
    }

    @Implement(identityInternalContract.readEvaluatorMetrics)
    readEvaluatorMetrics() {
        return procedure(identityInternalContract.readEvaluatorMetrics)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* MetricStoreRepository
                return {
                    readings: [...(yield* repository.readsForEvaluator(input))],
                }
            })
    }

    @Implement(identityInternalContract.listMetricDashboards)
    listMetricDashboards() {
        return procedure(identityInternalContract.listMetricDashboards)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const repository = yield* MetricStoreRepository
                return {
                    dashboards: [...(yield* repository.listDashboards())],
                }
            })
    }

    @Implement(identityInternalContract.createMetricDashboard)
    createMetricDashboard() {
        return procedure(identityInternalContract.createMetricDashboard)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* MetricStoreRepository
                return yield* repository.createDashboard(
                    input.input,
                    input.panels
                )
            })
    }

    @Implement(identityInternalContract.updateMetricDashboard)
    updateMetricDashboard() {
        return procedure(identityInternalContract.updateMetricDashboard)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* MetricStoreRepository
                return yield* repository.updateDashboard(
                    input.id,
                    input.input,
                    input.panels ?? undefined
                )
            })
    }

    @Implement(identityInternalContract.deleteMetricDashboard)
    deleteMetricDashboard() {
        return procedure(identityInternalContract.deleteMetricDashboard)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* MetricStoreRepository
                return {
                    deleted: yield* repository.deleteDashboard(input.id),
                }
            })
    }
}
