import {
    createModuleContext,
    EffectRuntimeModule,
    EffectHost,
    EffectHostModule,
} from '@deployer/nest-effect'
import { registerSchemaCodecs } from '@deployer/shared/config/drizzle/schema-codecs'
import { EnvModule } from '@deployer/shared/config/env/env.module'
import { AuthModule } from '@deployer/shared/core/modules/auth/auth.module'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import { AppLifecycleModule } from '@deployer/shared/core/modules/lifecycle/lifecycle.module'
import {
    DEPENDENCIES,
    PreflightModule,
    ServiceClientModule,
    ServiceHealthModule,
    createOrpcModule,
} from '@deployer/shared/server'
import { HealthModule } from '@deployer/shared/server/health/health.module'

import { reportDenial } from '@identity/core/orpc/denial'

import { AccessReviewDomainModule } from './modules/access-review/access-review.module'
import { AiDomainModule } from './modules/ai/ai.module'
import { AnalyticsDomainModule } from './modules/analytics/analytics.module'
import { AttentionDomainModule } from './modules/attention/attention.module'
import { ApiKeyDomainModule } from './modules/api-key/api-key.module'
import { ApprovalDomainModule } from './modules/approval/approval.module'
import { AuditDomainModule } from './modules/audit/audit.module'
import { AuthzCatalogueDomainModule } from './modules/authz/authz-catalogue.module'
import { BillingDomainModule } from './modules/billing/billing.module'
import { ChatopsDomainModule } from './modules/chatops/chatops.module'
import { IdentityInternalReadsDomainModule } from './modules/internal-reads/internal-reads.module'
import { IncidentPostmortemsDomainModule } from './modules/incident-postmortems/incident-postmortems.module'
import { AlertEvaluatorDomainModule } from './modules/notifications/alert-evaluator.module'
import { NotificationsDomainModule } from './modules/notifications/notifications.module'
import { NotificationRoutesDomainModule } from './modules/notifications/notification-routes.module'
import { OperationalReportsDomainModule } from './modules/operational-reports/operational-reports.module'
import { PreferencesDomainModule } from './modules/preferences/preferences.module'
import { OrganizationDomainModule } from './modules/organization/organization.module'
import { PlatformMetricsDomainModule } from './modules/platform-metrics/platform-metrics.module'
import { PushDomainModule } from './modules/push/push.module'
import { RoleSeedModule } from './modules/role/role-seed.module'
import { RoleDomainModule } from './modules/role/role.module'
import { SessionDomainModule } from './modules/session/session.module'
import { SsoDomainModule } from './modules/sso/sso.module'
import { StepUpDomainModule } from './modules/step-up/step-up.module'
import { StatusPageDomainModule } from './modules/status-page/status-page.module'
import { UserDomainModule } from './modules/user/user.module'
import { WorkloadIdentityDomainModule } from './modules/workload-identity/workload-identity.module'
import { IdentityWorkerTasksModule } from './modules/worker-tasks/worker-tasks.module'

// Module-load, not a lifecycle hook: the column codecs run at QUERY time and the
// first query can happen during bootstrap — before any `onModuleInit`.
registerSchemaCodecs()

// Identity tasks run inside this API via the internal worker-task contract.
const SERVICE_NAME = 'svc-identity'

/**
 * The identity service.
 *
 * Owns: user, permission, push, analytics.
 *
 * ── WHAT A SERVICE ROOT MODULE CONTAINS ─────────────────────────────────────
 * Imports, plus the one provider every domain shares: `DatabasePort`, aliased
 * to the global database service. A domain module owns its own controllers and
 * providers; declaring them twice would be a second place to look.
 *
 * ── THE SHARED IMPORTS, AND WHY EACH IS HERE ────────────────────────────────
 *   EnvModule, DatabaseModule   configuration + the pool
 *   PreflightModule             proves dependencies BEFORE serving (binds readiness)
 *   ServiceHealthModule         `/health` (liveness) and `/health/ready`
 *   HealthModule                the REAL indicators + their live stream
 *   createOrpcModule()          the transport policy, identical in every app
 */
export class IdentityServiceModule extends createModuleContext({
    imports: [
        EnvModule,
        AppLifecycleModule.forRoot(),
        DatabaseModule,
        // ── WHY EVERY SERVICE IMPORTS THE AUTH MODULE ────────────────────────────
        // `createOrpcModule()` injects `AuthCoreService` to build the auth plugin that
        // populates `context.auth`, so the service it injects has to be in this app's
        // graph. Without it the boot fails with `Nest can't resolve dependencies of
        // the Symbol(ORPC_NEST_MODULE_CONFIG) … AuthCoreService at index [1]`, which
        // names neither this module nor the missing import.
        //
        // A service is NOT the session authority — the BFF is — but it must still be
        // able to RESOLVE a session from the request the BFF forwards, which is what
        // binding the same plugin everywhere buys. This is the identical wiring the
        // BFF uses, deliberately: the two sides must agree on what a session is.
        AuthModule,
        PreflightModule.forRoot({ dependencies: DEPENDENCIES.platform }),
        ServiceHealthModule,
        HealthModule.forRoot({ indicators: 'platform' }),
        // `.effect()` handlers resolve services from `effect/context`; the runtime
        // contributes that context per request without changing the shared policy.
        EffectHostModule,
        createOrpcModule({
            boundary: {
                service: SERVICE_NAME,
                onDomainFailure: reportDenial,
            },
            extraContext: {
                inject: [EffectHost],
                resolve: (executionContext, host) => ({
                    'effect/context': host.contextFor(
                        executionContext.getClass()
                    ),
                }),
            },
        }),

        EffectRuntimeModule,

        // The transport identity uses to ask health for probe aggregates (analytics reads
        // health-owned rows through health's internal contract, never directly).
        ServiceClientModule.forRoot(),

        UserDomainModule,
        AccessReviewDomainModule,
        AiDomainModule,
        AttentionDomainModule,
        PushDomainModule,
        AnalyticsDomainModule,
        ApiKeyDomainModule,
        ApprovalDomainModule,
        AuditDomainModule,
        AuthzCatalogueDomainModule,
        BillingDomainModule,
        ChatopsDomainModule,
        IdentityInternalReadsDomainModule,
        IncidentPostmortemsDomainModule,
        AlertEvaluatorDomainModule,
        NotificationsDomainModule,
        NotificationRoutesDomainModule,
        OperationalReportsDomainModule,
        PreferencesDomainModule,
        OrganizationDomainModule,
        PlatformMetricsDomainModule,
        RoleDomainModule,
        RoleSeedModule,
        SessionDomainModule,
        SsoDomainModule,
        StepUpDomainModule,
        StatusPageDomainModule,
        IdentityWorkerTasksModule,
        WorkloadIdentityDomainModule,
    ],
}) {}
