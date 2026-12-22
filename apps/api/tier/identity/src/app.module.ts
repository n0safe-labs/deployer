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
    HealthModule,
    PreflightModule,
    ServiceHealthModule,
    createOrpcModule,
} from '@deployer/shared/server'

import { reportDenial } from '@identity/core/orpc/denial'

import { AnalyticsDomainModule } from './modules/analytics/analytics.module'
import { ApiKeyDomainModule } from './modules/api-key/api-key.module'
import { ApprovalDomainModule } from './modules/approval/approval.module'
import { AuditDomainModule } from './modules/audit/audit.module'
import { AuthzCatalogueDomainModule } from './modules/authz/authz-catalogue.module'
import { ElevationDomainModule } from './modules/elevation/elevation.module'
import { GuardrailDomainModule } from './modules/guardrail/guardrail.module'
import { OrganizationDomainModule } from './modules/organization/organization.module'
import { PushDomainModule } from './modules/push/push.module'
import { RoleSeedModule } from './modules/role/role-seed.module'
import { RoleDomainModule } from './modules/role/role.module'
import { IdentityRuntimeAppRouteModule } from './modules/runtime-app/runtime-app.module'
import { SsoDomainModule } from './modules/sso/sso.module'
import { StepUpDomainModule } from './modules/step-up/step-up.module'
import { UserDomainModule } from './modules/user/user.module'

// Module-load, not a lifecycle hook: the column codecs run at QUERY time and the
// first query can happen during bootstrap — before any `onModuleInit`.
registerSchemaCodecs()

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
                service: 'svc-identity',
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

        UserDomainModule,
        PushDomainModule,
        AnalyticsDomainModule,
        ApiKeyDomainModule,
        ApprovalDomainModule,
        AuditDomainModule,
        AuthzCatalogueDomainModule,
        GuardrailDomainModule,
        ElevationDomainModule,
        OrganizationDomainModule,
        RoleDomainModule,
        RoleSeedModule,
        SsoDomainModule,
        StepUpDomainModule,
        IdentityRuntimeAppRouteModule,
    ],
}) {}
