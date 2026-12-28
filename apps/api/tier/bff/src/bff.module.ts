import {
    createModuleContext,
    EffectHost,
    EffectHostModule,
    EffectRuntimeModule,
} from '@deployer/nest-effect'
import { installScopeCapabilitySource } from '@deployer/shared/core/authz/access-policy/access-policy'
import { RemoteProjectScopeCapabilitySource } from '@deployer/shared/core/authz/project-scope-capability/project-scope-capability.remote'
import { RoleCatalogueRemoteModule } from '@deployer/shared/core/authz/role-catalogue-remote.module'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { AppLifecycleModule } from '@deployer/shared/core/modules/lifecycle/lifecycle.module'
import { ProjectionNodeSecretsModule } from '@deployer/shared/core/modules/node-state/projection-node-secrets.module'
import { PeerReads } from '@deployer/shared/core/modules/peer-reads/peer-reads'
import {
    createOrpcModule,
    PreflightModule,
    DEPENDENCIES,
    ServiceClientModule,
    ServiceClients,
    ServiceHealthModule,
} from '@deployer/shared/server'

import { EnvModule } from '@/config/env/env.module'
import { RemoteAuthModule } from '@/core/modules/auth/remote-auth.module'

import { bffServiceClientOptions } from './clients/service-client-options'
import { ServiceClientsModule } from './clients/service-clients.module'
import { AccessModule } from './modules/access/access.module'
import { AccessReviewModule } from './modules/access-review/access-review.module'
import { AiModule } from './modules/ai/ai.module'
import { AlertsModule } from './modules/alerts/alerts.module'
import { AuthSessionModule } from './modules/auth/auth-session.module'
import { BackupsModule } from './modules/backups/backups.module'
import { BillingModule } from './modules/billing/billing.module'
import { BitbucketIntegrationsModule } from './modules/bitbucket-integrations/bitbucket-integrations.module'
import { BoardModule } from './modules/board/board.module'
import { BuildServersModule } from './modules/build-servers/build-servers.module'
import { BuildsModule } from './modules/builds/builds.module'
import { CdnModule } from './modules/cdn/cdn.module'
import { ChatopsModule } from './modules/chatops/chatops.module'
import { ConfigModule } from './modules/config/config.module'
import { ContainersModule } from './modules/containers/containers.module'
import { DatabasesModule } from './modules/databases/databases.module'
import { DeclarativeModule } from './modules/declarative/declarative.module'
import { DockerCleanupModule } from './modules/docker-cleanup/docker-cleanup.module'
import { DocsModule } from './modules/docs/docs.module'
import { EdgeModule } from './modules/edge/edge.module'
import { EmailModule } from './modules/email/email.module'
import { FlagsModule } from './modules/flags/flags.module'
import { FleetModule } from './modules/fleet/fleet.module'
import { GroupAccessModule } from './modules/group-access/group-access.module'
import { GroupsModule } from './modules/groups/groups.module'
import { PlatformHealthModule } from './modules/health/platform-health.module'
import { I18nModule } from './modules/i18n/i18n.module'
import { IdentitySsoModule } from './modules/identity-sso/identity-sso.module'
import { InboxModule } from './modules/inbox/inbox.module'
import { IngressModule } from './modules/ingress/ingress.module'
import { IntegrationsModule } from './modules/integrations/integrations.module'
import { KubernetesModule } from './modules/kubernetes/kubernetes.module'
import { LogDrainsModule } from './modules/log-drains/log-drains.module'
import { LogsModule } from './modules/logs/logs.module'
import { MeshModule } from './modules/mesh/mesh.module'
import { MeshViewModule } from './modules/mesh-view/mesh-view.module'
import { MeteringModule } from './modules/metering/metering.module'
import { NetworkModule } from './modules/network/network.module'
import { NotificationsModule } from './modules/notifications/notifications.module'
import { OnCallModule } from './modules/on-call/on-call.module'
import { OrganizationsModule } from './modules/organizations/organizations.module'
import { PlatformAuditInterceptor } from './modules/platform-audit/interceptors/platform-audit.interceptor'
import { PlatformAuditModule } from './modules/platform-audit/platform-audit.module'
import { PlatformMetricsModule } from './modules/platform-metrics/platform-metrics.module'
import { PreviewsModule } from './modules/previews/previews.module'
import { ProjectsModule } from './modules/projects/projects.module'
import { ProvisioningModule } from './modules/provisioning/provisioning.module'
import { RegistriesModule } from './modules/registries/registries.module'
import { ReleasesModule } from './modules/releases/releases.module'
import { RequestsModule } from './modules/requests/requests.module'
import { SchedulesModule } from './modules/schedules/schedules.module'
import { SecretsProvidersModule } from './modules/secrets-providers/secrets-providers.module'
import { ServiceBuildModule } from './modules/service-build/service-build.module'
import { ServiceHealthTabsModule } from './modules/service-health/service-health.module'
import { ServiceObservabilityModule } from './modules/service-observability/service-observability.module'
import { ServiceRuntimeModule } from './modules/service-runtime/service-runtime.module'
import { ServicesModule } from './modules/services/services.module'
import { SettingsModule } from './modules/settings/settings.module'
import { SetupModule } from './modules/setup/setup.module'
import { StatusPageModule } from './modules/status-page/status-page.module'
import { StorageBucketsModule } from './modules/storage-buckets/storage-buckets.module'
import { SystemModule } from './modules/system/system.module'
import { TemplateModule } from './modules/template/template.module'
import { UpgradeModule } from './modules/upgrade/upgrade.module'
import { UploadsModule } from './modules/uploads/uploads.module'
import { UsageModule } from './modules/usage/usage.module'
import { WebhooksModule } from './modules/webhooks/webhooks.module'
import { WorkloadIdentityModule } from './modules/workload-identity/workload-identity.module'
import { WorkerTasksModule } from './modules/worker-tasks/worker-tasks.module'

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
 * `docs/architecture/bff-v2-migration.md`); the delegation controllers are gone. The setup
 * module is a thin forwarder to the orchestrator setup app; `/setup/done` stays local.
 *
 * ── WHY IT DECLARES NO DB DEPENDENCIES ──────────────────────────────────────
 * The BFF opens no database: every read and write is composed through service contracts.
 * `PreflightModule.forRoot({ dependencies: DEPENDENCIES.none })` therefore declares no
 * Postgres/schema/Redis dependency; the orchestrator owns the platform boot and the database.
 */
export class BffModule extends createModuleContext({
    imports: [
        EnvModule,
        // `forRoot()` IS REQUIRED: the class is `@Module({})`, so importing it bare registers no
        // providers and every consumer of the `AppLifecycle` tag fails to resolve at boot.
        AppLifecycleModule.forRoot(),
        // Global DB-free projection reader for node secrets (PlatformSecret + PurposeSecrets).
        ProjectionNodeSecretsModule,
        // The authz gate decides from the `roles` table; without this it falls back to the code
        // table and would refuse every custom role.
        RoleCatalogueRemoteModule,
        RemoteAuthModule,
        // The dependency gate. Binds `SERVICE_READINESS`, so `/health/ready` and the boot check
        // are the same answer by construction.
        PreflightModule.forRoot({ dependencies: DEPENDENCIES.none }),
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
        ServiceClientModule.forRoot(bffServiceClientOptions),
        ServiceClientsModule,

        // The published API document: `/openapi.json` and `/reference`.
        DocsModule,

        // ── THE WIZARD'S FORWARDING SURFACE ─────────────────────────────────
        // Thin forwarder to the orchestrator setup app for `/setup/*`; only the
        // plain `/setup/done` page remains local. No DB or setup-service imports.
        SetupModule,

        // ── SCREENS ─────────────────────────────────────────────────────────
        BoardModule,
        BackupsModule,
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
        ContainersModule,
        StorageBucketsModule,
        DatabasesModule,
        DeclarativeModule,
        DockerCleanupModule,
        TemplateModule,
        StatusPageModule,
        ChatopsModule,
        WorkloadIdentityModule,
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
        WorkerTasksModule,
    ],
    providers: [
        // Services compose project-scoped reads, so the gate evaluates the SAME project-scoped
        // declarations the project service does. The project service answers through its signed
        // internal-reads contract, installed into the same process policy.
        {
            provide: RemoteProjectScopeCapabilitySource,
            useFactory: (
                services: ServiceClients['Service'],
                secrets: PlatformSecret['Service']
            ) => {
                const source = new RemoteProjectScopeCapabilitySource.live(
                    new PeerReads(services, secrets, 'svc-bff')
                )
                installScopeCapabilitySource(source)
                return source
            },
            inject: [ServiceClients, PlatformSecret],
        },
    ],
}) {}
