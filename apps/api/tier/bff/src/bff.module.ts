import {
    createModuleContext,
    EffectHost,
    EffectHostModule,
    EffectRuntimeModule,
} from '@deployer/nest-effect'
import { registerSchemaCodecs } from '@deployer/shared/config/drizzle/schema-codecs'
import { EnvModule } from '@deployer/shared/config/env/env.module'
import { installScopeCapabilitySource } from '@deployer/shared/core/authz/access-policy/access-policy'
import { ProjectScopeCapabilitySource } from '@deployer/shared/core/authz/project-scope-capability/project-scope-capability.source'
import { RoleCatalogueModule } from '@deployer/shared/core/authz/role-catalogue.module'
import { AuthModule } from '@deployer/shared/core/modules/auth/auth.module'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import type { GlobalDatabase } from '@deployer/shared/core/modules/database/global/global-database/global-database.service'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { AppLifecycleModule } from '@deployer/shared/core/modules/lifecycle/lifecycle.module'
import { TraefikCoreModule } from '@deployer/shared/core/modules/traefik/traefik.module'
import {
    createOrpcModule,
    PreflightModule,
    DEPENDENCIES,
    ServiceHealthModule,
} from '@deployer/shared/server'

import { ServiceClientModule } from './clients/service-client.module'
import { AccessModule } from './modules/access/access.module'
import { AccessReviewModule } from './modules/access-review/access-review.module'
import { AcmeHttp01Module } from './modules/acme-http01/acme-http01.module'
import { BffActivityModule } from './modules/activity/activity.module'
import { AiModule } from './modules/ai/ai.module'
import { AlertsModule } from './modules/alerts/alerts.module'
import { AttentionMaintenanceModule } from './modules/attention/attention-maintenance.module'
import { AttentionOwnershipModule } from './modules/attention/attention-ownership.module'
import { AuditStreamModule } from './modules/audit-stream/audit-stream.module'
import { AuthSessionModule } from './modules/auth/auth-session.module'
import { BackupsModule } from './modules/backups/backups.module'
import { BillingModule } from './modules/billing/billing.module'
import { BitbucketIntegrationsModule } from './modules/bitbucket-integrations/bitbucket-integrations.module'
import { BoardModule } from './modules/board/board.module'
import { BriefModule } from './modules/brief/brief.module'
import { BuildServersModule } from './modules/build-servers/build-servers.module'
import { BuildsModule } from './modules/builds/builds.module'
import { CdnModule } from './modules/cdn/cdn.module'
import { ChatopsModule } from './modules/chatops/chatops.module'
import { ClusterSetupModule } from './modules/cluster-setup/cluster-setup.module'
import { BffCommentsModule } from './modules/comments/comments.module'
import { ConfigModule } from './modules/config/config.module'
import { ConfigRepoModule } from './modules/config-repo/config-repo.module'
import { ConnectorsModule } from './modules/connectors/connectors.module'
import { ContainersModule } from './modules/containers/containers.module'
import { DatabasesModule } from './modules/databases/databases.module'
import { DeclarativeModule } from './modules/declarative/declarative.module'
import { DevSessionsModule } from './modules/dev-sessions/dev-sessions.module'
import { DiagnosticsModule } from './modules/diagnostics/diagnostics.module'
import { DockerCleanupModule } from './modules/docker-cleanup/docker-cleanup.module'
import { DocsModule } from './modules/docs/docs.module'
import { EdgeModule } from './modules/edge/edge.module'
import { EmailModule } from './modules/email/email.module'
import { EnvironmentCloneModule } from './modules/environment-clone/environment-clone.module'
import { EnvironmentDiffModule } from './modules/environment-diff/environment-diff.module'
import { EnvironmentMatrixModule } from './modules/environment-matrix/environment-matrix.module'
import { EnvironmentPauseModule } from './modules/environment-pause/environment-pause.module'
import { FailoverExecutionModule } from './modules/failover-execution/failover-execution.module'
import { FlagsModule } from './modules/flags/flags.module'
import { FleetModule } from './modules/fleet/fleet.module'
import { GameDayDrillsModule } from './modules/game-day-drills/game-day-drills.module'
import { GroupAccessModule } from './modules/group-access/group-access.module'
import { GroupsModule } from './modules/groups/groups.module'
import { PlatformHealthModule } from './modules/health/platform-health.module'
import { I18nModule } from './modules/i18n/i18n.module'
import { IdentitySsoModule } from './modules/identity-sso/identity-sso.module'
import { InboundWebhooksModule } from './modules/inbound-webhooks/inbound-webhooks.module'
import { InboxModule } from './modules/inbox/inbox.module'
import { IngressModule } from './modules/ingress/ingress.module'
import { IntegrationsModule } from './modules/integrations/integrations.module'
import { KubernetesModule } from './modules/kubernetes/kubernetes.module'
import { LogDrainsModule } from './modules/log-drains/log-drains.module'
import { LogsModule } from './modules/logs/logs.module'
import { MeshModule } from './modules/mesh/mesh.module'
import { MeshViewModule } from './modules/mesh-view/mesh-view.module'
import { MeteringModule } from './modules/metering/metering.module'
import { MonitoringModule } from './modules/monitoring/monitoring.module'
import { NetworkModule } from './modules/network/network.module'
import { NodeTelemetryModule } from './modules/node-telemetry/node-telemetry.module'
import { NotificationsModule } from './modules/notifications/notifications.module'
import { OnCallModule } from './modules/on-call/on-call.module'
import { OnboardingModule } from './modules/onboarding/onboarding.module'
import { OrganizationsModule } from './modules/organizations/organizations.module'
import { PlatformAuditInterceptor } from './modules/platform-audit/interceptors/platform-audit.interceptor'
import { PlatformAuditModule } from './modules/platform-audit/platform-audit.module'
import { PlatformMetricsModule } from './modules/platform-metrics/platform-metrics.module'
import { PreviewsModule } from './modules/previews/previews.module'
import { ProjectsModule } from './modules/projects/projects.module'
import { ProvisioningModule } from './modules/provisioning/provisioning.module'
import { RegistriesModule } from './modules/registries/registries.module'
import { RegistryMutationsModule } from './modules/registry-mutations/registry-mutations.module'
import { ReleasesModule } from './modules/releases/releases.module'
import { RequestsModule } from './modules/requests/requests.module'
import { RuntimeLogRetentionModule } from './modules/retention/retention.module'
import { RunbooksModule } from './modules/runbooks/runbooks.module'
import { RuntimeAppGovernanceModule } from './modules/runtime-app/runtime-app-governance.module'
import { RuntimeAppWorkloadCredentialsModule } from './modules/runtime-app/runtime-app-workload-credentials.module'
import { RuntimeAppModule } from './modules/runtime-app/runtime-app.module'
import { SavedViewsModule } from './modules/saved-views/saved-views.module'
import { ScheduleExecutorsModule } from './modules/schedule-executors/schedule-executors.module'
import { SchedulesModule } from './modules/schedules/schedules.module'
import { SchemaCompatibilityModule } from './modules/schema-compatibility/schema-compatibility.module'
import { SearchModule } from './modules/search/search.module'
import { SecretRotationModule } from './modules/secret-rotation/secret-rotation.module'
import { SecretsProvidersModule } from './modules/secrets-providers/secrets-providers.module'
import { ServiceBuildModule } from './modules/service-build/service-build.module'
import { ServiceHealthTabsModule } from './modules/service-health/service-health.module'
import { ServiceObservabilityModule } from './modules/service-observability/service-observability.module'
import { ServiceRuntimeModule } from './modules/service-runtime/service-runtime.module'
import { ServicesModule } from './modules/services/services.module'
import { SettingsModule } from './modules/settings/settings.module'
import { SetupModule } from './modules/setup/setup.module'
import { StacksModule } from './modules/stacks/stacks.module'
import { StatusDomainsModule } from './modules/status-domains/status-domains.module'
import { StatusPageModule } from './modules/status-page/status-page.module'
import { StorageBucketsModule } from './modules/storage-buckets/storage-buckets.module'
import { SystemModule } from './modules/system/system.module'
import { TemplateModule } from './modules/template/template.module'
import { TracesModule } from './modules/traces/traces.module'
import { UpgradeModule } from './modules/upgrade/upgrade.module'
import { UploadsModule } from './modules/uploads/uploads.module'
import { UsageModule } from './modules/usage/usage.module'
import { WebhooksModule } from './modules/webhooks/webhooks.module'
import { WorkloadIdentityModule } from './modules/workload-identity/workload-identity.module'

// The setup wizard's backend reads and writes sealed columns through this
// process, and its `onModuleInit` queries run before any later hook could
// register the codecs. Registering at MODULE LOAD is what makes the first read
// work. (It used to live in `modules/bootstrap`, which moved to the
// orchestrator.)
registerSchemaCodecs()

/**
 * bff — the edge, and nothing else.
 *
 * ── WHAT IT OWNS ────────────────────────────────────────────────────────────
 * Two things only, because they are the two things nothing behind it can do:
 *
 *   browser sessions   ONLY the edge parses a browser session. The services receive the
 *                      forwarded credentials and read the resolved actor, so there is one
 *                      session authority rather than N.
 *   screens            each procedure composes the services that own the data into the shape
 *                      one dashboard screen renders. None forwards a service's response.
 *
 * ── WHAT IT DELIBERATELY DOES NOT DO ────────────────────────────────────────
 * The old BFF also ran the platform's boot sequence (migrations, the Postgres/Redis/Traefik
 * supervisors), hosted the setup wizard's backend and 29 generated delegation controllers.
 * The boot pipeline and the supervisors now live in the orchestrator (phases 2–3 of
 * `docs/architecture/bff-v2-migration.md`); the delegation controllers are gone. Two
 * temporary tenants remain, each with its cutover phase: the wizard backend below (phase 5)
 * and the ingress route-table endpoint (phase 4, `TraefikCoreModule`).
 *
 * ── WHY IT STILL DECLARES THE PLATFORM DEPENDENCY SET ───────────────────────
 * `PreflightModule.forRoot(DEPENDENCIES.platform)` is what turns "the graph assembled" into
 * "the edge can serve": Postgres reachable, the schema migrated, Redis up. Without it the edge
 * would bind its port and report healthy while every screen it composes was about to fail.
 */
export class BffModule extends createModuleContext({
    imports: [
        EnvModule,
        // `forRoot()` IS REQUIRED: the class is `@Module({})`, so importing it bare registers no
        // providers and every consumer of the `AppLifecycle` tag fails to resolve at boot.
        AppLifecycleModule.forRoot(),
        DatabaseModule,
        // The authz gate decides from the `roles` table; without this it falls back to the code
        // table and would refuse every custom role.
        RoleCatalogueModule,
        AuthModule,
        // The dependency gate. Binds `SERVICE_READINESS`, so `/health/ready` and the boot check
        // are the same answer by construction.
        PreflightModule.forRoot({ dependencies: DEPENDENCIES.platform }),
        // The TRANSPORT for that verdict: `PreflightModule` binds the port but registers no route,
        // and compose probes `/health/ready`.
        ServiceHealthModule,
        // `.effect()` handlers resolve services from `effect/context`: the host contributes the
        // context of the module that owns the controller, per request.
        EffectHostModule,
        createOrpcModule({
            boundary: { service: 'bff' },
            extraContext: {
                inject: [EffectHost],
                resolve: (executionContext, host) => ({
                    'effect/context': host.contextFor(
                        executionContext.getClass()
                    ),
                }),
            },
            // One row per mutating request, with the actor and the route. The explicit recorders
            // in controllers add the few subjects that live only in a validated body (variable
            // keys, a release trigger's service); the interceptor skips those paths so nothing is
            // written twice.
            interceptors: {
                inject: [PlatformAuditInterceptor] as const,
                resolve: (interceptor) => [interceptor.intercept],
            },
        }),
        EffectRuntimeModule,

        // The typed clients to the five services. Imported (not declared as a provider below)
        // because the modules that CONSUME the registry are imported BY this one, and Nest resolves
        // providers UPWARD.
        ServiceClientModule,

        // The published API document: `/openapi.json` and `/reference`.
        DocsModule,

        // ── THE WIZARD'S BACKEND ────────────────────────────────────────────
        // Still here because the orchestrator forwards `/setup/*` and
        // `/setup/done` to `SETUP_API_URL`, and provisioning needs the platform
        // graph (Drizzle schema, migrations, auth). A temporary tenant: phase 5
        // of `docs/architecture/bff-v2-migration.md` moves it to the
        // orchestrator / setup app. The boot pipeline is NOT here any more —
        // pending global migrations and the platform supervisors live in the
        // orchestrator.
        SetupModule,

        // ── THE INGRESS ROUTE TABLE ─────────────────────────────────────────
        // `TraefikIngressConfigController` (`GET /internal/ingress/traefik-config`)
        // is what the ingress POLLS: its supervisor (this process) starts Traefik
        // with `--providers.http.endpoint=http://svc-bff:<port>/internal/ingress/traefik-config`.
        //
        // The endpoint is the BFF, but the controller lives in the CORE Traefik
        // module, which the split left out of this app. Measured in prod: every
        // hostname answered 404 and the ingress logged, once per poll,
        //
        //   Provider error: cannot fetch configuration data: received non-ok response code: 404
        //
        // while all seven services reported 1/1. Dev never showed it because its
        // ingress reads dynamic files from a volume instead of this endpoint.
        TraefikCoreModule,

        // ── SCREENS ─────────────────────────────────────────────────────────
        BoardModule,
        BffActivityModule,
        BackupsModule,
        BffCommentsModule,
        DiagnosticsModule,
        DevSessionsModule,
        EnvironmentPauseModule,
        EnvironmentCloneModule,
        EnvironmentDiffModule,
        EnvironmentMatrixModule,
        AiModule,
        BitbucketIntegrationsModule,
        BuildServersModule,
        BuildsModule,
        GroupAccessModule,
        GroupsModule,
        ServicesModule,
        ServiceBuildModule,
        ServiceRuntimeModule,
        ServiceObservabilityModule,
        ServiceHealthTabsModule,
        SchedulesModule,
        RunbooksModule,
        RuntimeAppModule,
        RuntimeAppGovernanceModule,
        RuntimeAppWorkloadCredentialsModule,
        SecretRotationModule,
        ProjectsModule,
        UploadsModule,
        ProvisioningModule,
        ReleasesModule,
        EmailModule,
        FleetModule,
        MeshModule,
        MeshViewModule,
        NetworkModule,
        NotificationsModule,
        AlertsModule,
        IngressModule,
        AccessModule,
        AccessReviewModule,
        IdentitySsoModule,
        PlatformAuditModule,
        SettingsModule,
        UpgradeModule,
        ConfigModule,
        UsageModule,
        MeteringModule,
        BillingModule,
        FlagsModule,
        RegistriesModule,
        RequestsModule,
        WebhooksModule,
        SecretsProvidersModule,
        SavedViewsModule,
        SearchModule,
        ContainersModule,
        StorageBucketsModule,
        DatabasesModule,
        DeclarativeModule,
        DockerCleanupModule,
        TemplateModule,
        StatusPageModule,
        OnboardingModule,
        ChatopsModule,
        WorkloadIdentityModule,
        AttentionMaintenanceModule,
        AttentionOwnershipModule,
        BriefModule,
        InboxModule,
        I18nModule,
        OrganizationsModule,
        IntegrationsModule,
        PreviewsModule,
        OnCallModule,
        LogDrainsModule,
        LogsModule,
        KubernetesModule,
        EdgeModule,
        CdnModule,

        // ── CLIENT SURFACE (public handshake + roll-up) ────────────────────
        AuthSessionModule,
        SystemModule,
        PlatformHealthModule,
        PlatformMetricsModule,
        ConfigRepoModule,
        StacksModule,
        ConnectorsModule,
        MonitoringModule,
        RuntimeLogRetentionModule,
        TracesModule,
        AuditStreamModule,
        StatusDomainsModule,
        InboundWebhooksModule,
        AcmeHttp01Module,
        FailoverExecutionModule,
        ClusterSetupModule,
        SchemaCompatibilityModule,
        GameDayDrillsModule,
        NodeTelemetryModule,
        ScheduleExecutorsModule,
        RegistryMutationsModule,
    ],
    providers: [
        // Services compose project-scoped reads, so the gate evaluates the SAME project-scoped
        // declarations the project service does. Read from the same tables, installed into the
        // same process policy.
        {
            provide: ProjectScopeCapabilitySource,
            useFactory: (database: { readonly db: GlobalDatabase }) => {
                const source = new ProjectScopeCapabilitySource.live(database)
                installScopeCapabilitySource(source)
                return source
            },
            inject: [DatabasePort],
        },
    ],
}) {}
