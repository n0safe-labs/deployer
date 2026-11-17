/**
 * GENERATED — the `analytics` surface, delegated to `identity`.
 *
 * Every method here is a CALL ON A TYPED CLIENT, not a relayed request: the input the
 * handler receives is the one the contract declares, and the client accepts exactly that
 * type. The BFF is a CLIENT of the service — which is what lets the orchestrators call
 * several and join the answers, and what the removed proxy middleware could not do,
 * because it relayed bytes it never parsed.
 *
 * ── WHY THERE IS NO `requireAuth()` HERE, AND WHAT IS DECLARED INSTEAD ──────
 * Authorization is a property of the PROCEDURE, and the service enforces it on the leg it
 * receives (it applies `requireAuth()`, `requireMesh()` and role gates to the procedures
 * that need them). Re-applying a blanket session requirement at the BFF would BREAK the
 * procedures that are legitimately public — the health probes, the mesh endpoints, the
 * setup surface — and would put one policy in two places, where the copy that drifts is
 * the one nobody reads. The caller's credentials still travel (see `service-auth-context`),
 * so the service decides with the real session in hand.
 *
 * `accessDelegated(reason)` says exactly that to the boot audit: the decision belongs to
 * `identity`, and this route is listed in the audit's delegated surface rather than in the
 * public one. It is a declaration, not an omission — an empty chain would make the BFF
 * unenforceable, which is what `AUTHZ-012` exists to remove.
 *
 * ── WHY THE CLIENT BINDS THE NAMESPACE CONTRACT ─────────────────────────────
 * `clients.effectFor(service, <namespaceContract>)` — not the service's combined contract. The
 * combined one puts `list`/`findById`/`create`/`update`/`delete` on two namespaces at once
 * (project and service both declare them), so its client omits those from the root type and
 * `clients.crud.list(...)` would not compile. Binding the namespace keeps every call
 * unambiguous by construction, with no aliasing rules to remember.
 *
 * ── WHY THE HANDLER YIELDS THE CLIENTS ──────────────────────────────────────
 * Every endpoint here is `procedure(contract).use(accessDelegated(…)).effect(...)`, the one
 * handler form the requirement audit understands. The registry is an Effect service
 * (`ServiceClients`), so a missing provider is a build error rather than a boot-time `undefined`.
 *
 * Regenerate with `scripts/gen-bff-delegation.py`; do not hand-edit.
 */

import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { analyticsContract } from '@deployer/identity-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import { ServiceClients } from '../../../clients/service-clients'

@Controller()
export class AnalyticsDelegationController {
    @Implement(analyticsContract.getResourceMetrics)
    getResourceMetrics() {
        return procedure(analyticsContract.getResourceMetrics)
            .use(
                accessDelegated(
                    'identity decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('identity', analyticsContract)
                    .getResourceMetrics(input)
            })
    }

    @Implement(analyticsContract.getApplicationMetrics)
    getApplicationMetrics() {
        return procedure(analyticsContract.getApplicationMetrics)
            .use(
                accessDelegated(
                    'identity decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('identity', analyticsContract)
                    .getApplicationMetrics(input)
            })
    }

    @Implement(analyticsContract.getDatabaseMetrics)
    getDatabaseMetrics() {
        return procedure(analyticsContract.getDatabaseMetrics)
            .use(
                accessDelegated(
                    'identity decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('identity', analyticsContract)
                    .getDatabaseMetrics(input)
            })
    }

    @Implement(analyticsContract.getDeploymentMetrics)
    getDeploymentMetrics() {
        return procedure(analyticsContract.getDeploymentMetrics)
            .use(
                accessDelegated(
                    'identity decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('identity', analyticsContract)
                    .getDeploymentMetrics(input)
            })
    }

    @Implement(analyticsContract.getServiceHealth)
    getServiceHealth() {
        return procedure(analyticsContract.getServiceHealth)
            .use(
                accessDelegated(
                    'identity decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('identity', analyticsContract)
                    .getServiceHealth(input)
            })
    }

    @Implement(analyticsContract.getRealTimeMetrics)
    getRealTimeMetrics() {
        return procedure(analyticsContract.getRealTimeMetrics)
            .use(
                accessDelegated(
                    'identity decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('identity', analyticsContract)
                    .getRealTimeMetrics(input)
            })
    }

    @Implement(analyticsContract.getResourceMetricsStream)
    getResourceMetricsStream() {
        return procedure(analyticsContract.getResourceMetricsStream)
            .use(
                accessDelegated(
                    'identity decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('identity', analyticsContract)
                    .getResourceMetricsStream(input)
            })
    }

    @Implement(analyticsContract.getDeploymentMetricsStream)
    getDeploymentMetricsStream() {
        return procedure(analyticsContract.getDeploymentMetricsStream)
            .use(
                accessDelegated(
                    'identity decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('identity', analyticsContract)
                    .getDeploymentMetricsStream(input)
            })
    }

    @Implement(analyticsContract.getServiceHealthStream)
    getServiceHealthStream() {
        return procedure(analyticsContract.getServiceHealthStream)
            .use(
                accessDelegated(
                    'identity decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('identity', analyticsContract)
                    .getServiceHealthStream(input)
            })
    }

    @Implement(analyticsContract.getRealTimeMetricsStream)
    getRealTimeMetricsStream() {
        return procedure(analyticsContract.getRealTimeMetricsStream)
            .use(
                accessDelegated(
                    'identity decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('identity', analyticsContract)
                    .getRealTimeMetricsStream(input)
            })
    }

    @Implement(analyticsContract.getResourceUsage)
    getResourceUsage() {
        return procedure(analyticsContract.getResourceUsage)
            .use(
                accessDelegated(
                    'identity decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('identity', analyticsContract)
                    .getResourceUsage(input)
            })
    }

    @Implement(analyticsContract.getUserActivity)
    getUserActivity() {
        return procedure(analyticsContract.getUserActivity)
            .use(
                accessDelegated(
                    'identity decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('identity', analyticsContract)
                    .getUserActivity(input)
            })
    }

    @Implement(analyticsContract.getActivitySummary)
    getActivitySummary() {
        return procedure(analyticsContract.getActivitySummary)
            .use(
                accessDelegated(
                    'identity decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('identity', analyticsContract)
                    .getActivitySummary(input)
            })
    }

    @Implement(analyticsContract.getApiUsage)
    getApiUsage() {
        return procedure(analyticsContract.getApiUsage)
            .use(
                accessDelegated(
                    'identity decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('identity', analyticsContract)
                    .getApiUsage(input)
            })
    }

    @Implement(analyticsContract.getDeploymentUsage)
    getDeploymentUsage() {
        return procedure(analyticsContract.getDeploymentUsage)
            .use(
                accessDelegated(
                    'identity decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('identity', analyticsContract)
                    .getDeploymentUsage(input)
            })
    }

    @Implement(analyticsContract.getStorageUsage)
    getStorageUsage() {
        return procedure(analyticsContract.getStorageUsage)
            .use(
                accessDelegated(
                    'identity decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('identity', analyticsContract)
                    .getStorageUsage(input)
            })
    }

    @Implement(analyticsContract.getResourceUsageStream)
    getResourceUsageStream() {
        return procedure(analyticsContract.getResourceUsageStream)
            .use(
                accessDelegated(
                    'identity decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('identity', analyticsContract)
                    .getResourceUsageStream(input)
            })
    }

    @Implement(analyticsContract.getDeploymentUsageStream)
    getDeploymentUsageStream() {
        return procedure(analyticsContract.getDeploymentUsageStream)
            .use(
                accessDelegated(
                    'identity decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('identity', analyticsContract)
                    .getDeploymentUsageStream(input)
            })
    }

    @Implement(analyticsContract.generateReport)
    generateReport() {
        return procedure(analyticsContract.generateReport)
            .use(
                accessDelegated(
                    'identity decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('identity', analyticsContract)
                    .generateReport(input)
            })
    }

    @Implement(analyticsContract.getReport)
    getReport() {
        return procedure(analyticsContract.getReport)
            .use(
                accessDelegated(
                    'identity decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('identity', analyticsContract)
                    .getReport(input)
            })
    }

    @Implement(analyticsContract.listReports)
    listReports() {
        return procedure(analyticsContract.listReports)
            .use(
                accessDelegated(
                    'identity decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('identity', analyticsContract)
                    .listReports(input)
            })
    }

    @Implement(analyticsContract.deleteReport)
    deleteReport() {
        return procedure(analyticsContract.deleteReport)
            .use(
                accessDelegated(
                    'identity decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('identity', analyticsContract)
                    .deleteReport(input)
            })
    }

    @Implement(analyticsContract.downloadReport)
    downloadReport() {
        return procedure(analyticsContract.downloadReport)
            .use(
                accessDelegated(
                    'identity decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('identity', analyticsContract)
                    .downloadReport(input)
            })
    }

    @Implement(analyticsContract.getReportContent)
    getReportContent() {
        return procedure(analyticsContract.getReportContent)
            .use(
                accessDelegated(
                    'identity decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('identity', analyticsContract)
                    .getReportContent(input)
            })
    }

    @Implement(analyticsContract.createReportConfig)
    createReportConfig() {
        return procedure(analyticsContract.createReportConfig)
            .use(
                accessDelegated(
                    'identity decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('identity', analyticsContract)
                    .createReportConfig(input)
            })
    }

    @Implement(analyticsContract.listReportConfigs)
    listReportConfigs() {
        return procedure(analyticsContract.listReportConfigs)
            .use(
                accessDelegated(
                    'identity decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('identity', analyticsContract)
                    .listReportConfigs(input)
            })
    }

    @Implement(analyticsContract.updateReportConfig)
    updateReportConfig() {
        return procedure(analyticsContract.updateReportConfig)
            .use(
                accessDelegated(
                    'identity decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('identity', analyticsContract)
                    .updateReportConfig(input)
            })
    }

    @Implement(analyticsContract.deleteReportConfig)
    deleteReportConfig() {
        return procedure(analyticsContract.deleteReportConfig)
            .use(
                accessDelegated(
                    'identity decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('identity', analyticsContract)
                    .deleteReportConfig(input)
            })
    }
}
