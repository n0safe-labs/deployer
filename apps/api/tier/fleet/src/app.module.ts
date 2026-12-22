import {
    createModuleContext,
    EffectHost,
    EffectRuntimeModule,
    EffectHostModule,
} from '@deployer/nest-effect'
import { registerSchemaCodecs } from '@deployer/shared/config/drizzle/schema-codecs'
import { EnvModule } from '@deployer/shared/config/env/env.module'
import { RoleCatalogueModule } from '@deployer/shared/core/authz/role-catalogue.module'
import { AuthModule } from '@deployer/shared/core/modules/auth/auth.module'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import { CoreDockerModule } from '@deployer/shared/core/modules/docker/docker.module'
import { AppLifecycleModule } from '@deployer/shared/core/modules/lifecycle/lifecycle.module'
import { MeshCoreModule } from '@deployer/shared/core/modules/mesh/mesh-core.module'
import { SupervisorsModule } from '@deployer/shared/core/modules/supervision/index'
import { EdgeConnectorHandoffModule } from '@deployer/shared/core/modules/supervisors/platform/edge-connector-handoff.module'
import { SwarmInventoryModule } from '@deployer/shared/core/modules/swarm/swarm-inventory.module'
import {
    DEPENDENCIES,
    HealthModule,
    PreflightModule,
    ServiceClientModule,
    ServiceHealthModule,
    createOrpcModule,
} from '@deployer/shared/server'

import { AcmeHttp01Module } from './modules/acme-http01/acme-http01.module'
import { BuildMembersModule } from './modules/build-members/build-members.module'
import { CloudModule } from './modules/cloud/cloud.module'
import { ClusterModule } from './modules/cluster/cluster.module'
import { ClusterSetupModule } from './modules/cluster-setup/cluster-setup.module'
import { DrReplicationModule } from './modules/dr-replication/dr-replication.module'
import { EnrollmentModule } from './modules/enrollment/enrollment.module'
import { EventsModule } from './modules/events/events.module'
import { FailoverExecutionModule } from './modules/failover-execution/failover-execution.module'
import { FleetModule } from './modules/fleet/fleet.module'
import { NodeOperationsModule } from './modules/fleet/node-operations.module'
import { DriftReconciliationModule } from './modules/fleet/services/drift-reconciliation/drift-reconciliation.module'
import { GameDayDrillsModule } from './modules/game-day-drills/game-day-drills.module'
import { GitProvidersModule } from './modules/git-providers/git-providers.module'
import { PreviewsModule } from './modules/git-providers/previews/previews.module'
import { IngressModule } from './modules/ingress/ingress.module'
import { IslandModeModule } from './modules/island-mode/island-mode.module'
import { MeshViewModule } from './modules/mesh-view/mesh-view.module'
import { NodeTelemetryModule } from './modules/node-telemetry/node-telemetry.module'
import { PlatformModule } from './modules/platform/platform.module'
import { ProviderSchemaModule } from './modules/provider-schema/provider-schema.module'
import { ProvidersModule } from './modules/providers/providers.module'
import { ReachabilityModule } from './modules/reachability/reachability.module'
import { RegistryMutationsModule } from './modules/registry-mutations/registry-mutations.module'
import { FleetRuntimeAppRouteModule } from './modules/runtime-app/runtime-app.module'
import { SchemaCompatibilityModule } from './modules/schema-compatibility/schema-compatibility.module'
import { SecretsModule } from './modules/secrets/secrets.module'
import { StatusChecksModule } from './modules/status-checks/status-checks.module'

// ── THE NODE INVENTORY: WHAT MAKES `/nodes/servers` NON-EMPTY ──────────────
// `SwarmInventoryModule` owns `NodeInventoryService`, the only writer of the
// SHARED `cluster_nodes` table (`GlobalClusterNodesRepository.enrollLocalNode`)
// and the periodic `docker node ls` sweep that keeps it fresh.
//
// It was imported by NOTHING in this tier (this is blocker 5 in
// `docs/API-CUTOVER-STATUS.md`). The monolith imports it, which is why
// the split stack looked fine while the registry was empty — and empty is not
// inert, it is the difference between a working node page and a dead one:
//
//   GET /cluster/nodes   → 200, one node  (reads live swarm state)
//   GET /nodes/servers   → 200 {"items":[]}  (reads cluster_nodes)
//   cluster_nodes rows   → 0
//
// `/nodes/servers` feeds `useFleetServers`, and the node detail page matches the
// route id against THAT list — so the dashboard links to
// `/dashboard/nodes/<id>` and lands on "Node not found". The node also has FKs
// onto it (`resource_ownership_index.owner_node_id`,
// `cluster_join_grants`), so mesh resource registration was exposed to foreign
// key violations for the same reason.
//
// Fleet owns the inventory: it already hosts `MeshCoreModule`, and
// `clusterNodes` is in its own repository (`FleetRepository`).

// Module-load, not a lifecycle hook: the column codecs run at QUERY time and the
// first query can happen during bootstrap — before any `onModuleInit`.
registerSchemaCodecs()

/**
 * The fleet service.
 *
 * Owns: cluster, fleet, providers, provider-schema, reachability, platform.
 *
 * ── WHAT A SERVICE ROOT MODULE CONTAINS ─────────────────────────────────────
 * Imports only, plus the one provider that is the app's own: the Effect key of the shared
 * database. No controllers: a domain module owns those, and a root module that also declared
 * some would be a second place to look for what this app serves.
 *
 * ── THE SHARED IMPORTS, AND WHY EACH IS HERE ────────────────────────────────
 *   EnvModule, DatabaseModule   configuration + the pool
 *   PreflightModule             proves dependencies BEFORE serving (binds readiness)
 *   ServiceHealthModule         `/health` (liveness) and `/health/ready`
 *   HealthModule                the REAL indicators + their live stream
 *   createOrpcModule()          the transport policy, identical in every app
 */
export class FleetServiceModule extends createModuleContext({
    imports: [
        EnvModule,
        AppLifecycleModule.forRoot(),
        DatabaseModule,
        CoreDockerModule,
        // The authz gate decides from the `roles` table; without this it falls back to the code table
        // and would refuse every custom role (`SEC-062`, `SEC-055`).
        RoleCatalogueModule,
        // The `EffectHost` every module forks background work on and the request context is read from.
        EffectHostModule,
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
        PreflightModule.forRoot({ dependencies: DEPENDENCIES.database }),
        ServiceHealthModule,
        HealthModule.forRoot({ indicators: 'database' }),
        // `.effect()` handlers resolve services from `effect/context`. `contextFor(controller)` — not the flat
        // `host.context()` — is what makes the requirement gate honest: a handler sees its own module's providers, its
        // imports' exports and the global modules, which is exactly what `UnmetOf` claimed at compile time. Reading the
        // whole container here let a handler reach a service its module never imported, and the type audit could not see it.
        createOrpcModule({
            boundary: { service: 'svc-fleet', passThroughFailures: true },
            extraContext: {
                inject: [EffectHost],
                resolve: (_executionContext, host) => ({
                    'effect/context': host.contextFor(
                        _executionContext.getClass()
                    ),
                }),
            },
        }),
        // The Effect services of the modules already migrated (see `app.layers.ts`).
        EffectRuntimeModule,
        // Fleet receives the webhooks; runtime owns deployments, so fleet reaches it by contract.
        ServiceClientModule.forRoot(),
        // The orchestrator is the supervisor host. Fleet ONLY contributes the
        // edge-connector handoff supervisor, because this compose stack mounts the
        // handoff volume here; it deactivates itself when that directory is unset.
        SupervisorsModule.forRoot(),
        EdgeConnectorHandoffModule,

        ClusterModule,
        CloudModule,
        FleetModule,
        NodeOperationsModule,
        // The mesh procedures this node serves itself: the ping, its metrics, the event streams and
        // controller's duplicate routes, which are the monolith's leftovers.
        // The event-sync procedures have no handler in `MeshCoreModule`; this
        // module is the fleet's own surface for them.
        EventsModule,
        // ── WHY FLEET HOSTS THE MESH, AND RUNTIME MUST NOT ──────────────────────
        // `meshContract` is owned by `@deployer/fleet-contracts`, and the BFF
        // delegates the `mesh` namespace to "fleet"
        // (`clients.for("fleet", meshContract)`). `MeshCoreModule` is what
        // DECLARES those controllers — so without this import every mesh call
        // through the BFF 404s, because the delegation target served neither.
        //
        // `runtime` also imports it, for the dispatcher its docker stack needs
        // internally. Both register the controllers in their OWN process, which
        // is harmless: they are separate deployables, and only the one the BFF
        // targets is reachable from the public surface.
        MeshCoreModule,
        // The mesh as the dashboard sees it, read from the node's agent.
        MeshViewModule,
        SecretsModule,
        // Takes a node that holds a join token into the fleet.
        EnrollmentModule,
        // Enrolls this node into `cluster_nodes` on boot and keeps the fleet
        // inventory fresh. See the import comment above for what breaks without it.
        SwarmInventoryModule,
        PlatformModule,
        IngressModule,
        ProvidersModule,
        GitProvidersModule,
        PreviewsModule,
        ProviderSchemaModule,
        ReachabilityModule,
        FleetRuntimeAppRouteModule,
        StatusChecksModule,
        AcmeHttp01Module,
        FailoverExecutionModule,
        NodeTelemetryModule,
        RegistryMutationsModule,
        ClusterSetupModule,
        SchemaCompatibilityModule,
        GameDayDrillsModule,
        DriftReconciliationModule,
        DrReplicationModule,
        IslandModeModule,
        BuildMembersModule,
    ],
}) {}
