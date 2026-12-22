import { describe, expect, it } from 'vitest'

import { fleetServiceContract } from '@deployer/fleet-contracts'
import {
    auditController,
    controllerDeclarations,
    type AccessAudit,
} from '@deployer/nest-effect'
import {
    readDeclarationViolations,
    requiredPermissions,
} from '@deployer/shared/core/authz/declaration-rules'

import { AcmeHttp01Controller } from './modules/acme-http01/controllers/acme-http01.controller'
import { BuildMembersController } from './modules/build-members/build-members.controller'
import { CloudController } from './modules/cloud/controllers/cloud.controller'
import { ClusterController } from './modules/cluster/controllers/cluster.controller'
import { ClusterSetupController } from './modules/cluster-setup/controllers/cluster-setup.controller'
import { DrReplicationController } from './modules/dr-replication/dr-replication.controller'
import { FailoverExecutionController } from './modules/failover-execution/controllers/failover-execution.controller'
import { FleetController } from './modules/fleet/controllers/fleet.controller'
import { DriftReconciliationController } from './modules/fleet/services/drift-reconciliation/drift-reconciliation.controller'
import { GameDayDrillsController } from './modules/game-day-drills/controllers/game-day-drills.controller'
import { GitProviderConnectionsController } from './modules/git-providers/controllers/git-provider-connections.controller'
import { GitProviderWebhooksController } from './modules/git-providers/previews/controllers/git-provider-webhooks.controller'
import { PreviewsController } from './modules/git-providers/previews/controllers/previews.controller'
import { IngressController } from './modules/ingress/controllers/ingress.controller'
import { IslandModeController } from './modules/island-mode/island-mode.controller'
import { MeshViewController } from './modules/mesh-view/mesh-view.controller'
import { NodeTelemetryController } from './modules/node-telemetry/node-telemetry.controller'
import { PlatformManagedWebController } from './modules/platform/controllers/platform-managed-web.controller'
import { PlatformController } from './modules/platform/controllers/platform.controller'
import { PreviewProtectionController } from './modules/previews/preview-protection.controller'
import { ProviderSchemaController } from './modules/provider-schema/controllers/provider-schema.controller'
import { GitHubAppsController } from './modules/providers/code/github/controllers/github-account.controller'
import { GithubWebhooksController } from './modules/providers/code/github/controllers/github.webhooks.controller'
import { PreviewController } from './modules/providers/code/github/controllers/preview.controller'
import { GitlabAppsController } from './modules/providers/code/gitlab/controllers/gitlab-account.controller'
import { GitlabWebhooksController } from './modules/providers/code/gitlab/controllers/gitlab.webhooks.controller'
import { CloudflareController } from './modules/providers/dns/cloudflare/controllers/cloudflare.controller'
import { RegistriesController } from './modules/providers/registry/controllers/registries.controller'
import { ReachabilityController } from './modules/reachability/controllers/reachability.controller'
import { RegistryMutationsController } from './modules/registry-mutations/controllers/registry-mutations.controller'
import { SchemaCompatibilityController } from './modules/schema-compatibility/controllers/schema-compatibility.controller'
import { SecretInventoryController } from './modules/secrets/secret-inventory.controller'
import { StatusChecksController } from './modules/status-checks/controllers/status-checks.controller'
import { DnsProvidersController } from './shared/dns/controllers/dns-providers.controller'

/**
 * Every procedure this service exposes declares what it requires (`AUTHZ-012`, `SEC-064`).
 *
 * The declarations moved out of the contracts and into the controllers; this walks the controllers the service mounts and
 * fails when one is added without a declaration. The permission each one names is covered by the catalog's own tests; the
 * audit here is about the *presence* of a decision, which is what a new route silently drops.
 */

/** A namespace served by more than one controller (providers) audits the controllers as one surface. */
function merge(...audits: AccessAudit[]): AccessAudit {
    return {
        declared: audits.flatMap((audit) => audit.declared),
        undeclared: audits.flatMap((audit) => audit.undeclared),
        ambiguous: audits.flatMap((audit) => audit.ambiguous),
        publicSurface: audits.flatMap((audit) => audit.publicSurface),
        deferred: audits.flatMap((audit) => audit.deferred),
        delegated: audits.flatMap((audit) => audit.delegated),
    }
}

/**
 * Namespaces already converted: the declaration is in the controller and the contract carries none.
 * `mesh` is not part of `fleetServiceContract` (it is a separate router), so it is audited but not counted there.
 */
const converted = new Map<string, AccessAudit>([
    ['cluster', auditController(new ClusterController(), 'cluster')],
    [
        'clusterSetup',
        auditController(new ClusterSetupController(), 'clusterSetup'),
    ],
    ['cloud', auditController(new CloudController(), 'cloud')],
    ['nodes', auditController(new FleetController(), 'nodes')],
    ['previews', auditController(new PreviewController(), 'previews')],
    [
        'platform',
        merge(
            auditController(new PlatformController(), 'platform'),
            auditController(new PlatformManagedWebController(), 'platform')
        ),
    ],
    [
        'providerSchema',
        auditController(new ProviderSchemaController(), 'providerSchema'),
    ],
    [
        'providers',
        merge(
            auditController(new GitHubAppsController(), 'providers'),
            auditController(new GithubWebhooksController(), 'providers'),
            auditController(new GitlabAppsController(), 'providers'),
            auditController(new GitlabWebhooksController(), 'providers'),
            auditController(new DnsProvidersController(), 'providers'),
            auditController(new CloudflareController(), 'providers'),
            auditController(new RegistriesController(), 'providers')
        ),
    ],
    [
        'reachability',
        auditController(new ReachabilityController(), 'reachability'),
    ],
    ['secrets', auditController(new SecretInventoryController(), 'secrets')],
    ['ingress', auditController(new IngressController(), 'ingress')],
    [
        'statusChecks',
        auditController(new StatusChecksController(), 'statusChecks'),
    ],
    ['acmeHttp01', auditController(new AcmeHttp01Controller(), 'acmeHttp01')],
    [
        'failoverExecution',
        auditController(new FailoverExecutionController(), 'failoverExecution'),
    ],
    [
        'nodeTelemetry',
        auditController(new NodeTelemetryController(), 'nodeTelemetry'),
    ],
    [
        'registryMutations',
        auditController(new RegistryMutationsController(), 'registryMutations'),
    ],
    [
        'schemaCompatibility',
        auditController(
            new SchemaCompatibilityController(),
            'schemaCompatibility'
        ),
    ],
    [
        'safeFaultDrills',
        auditController(new GameDayDrillsController(), 'safeFaultDrills'),
    ],
    [
        'driftReconciliation',
        auditController(
            new DriftReconciliationController(),
            'driftReconciliation'
        ),
    ],
    [
        'drReplication',
        auditController(new DrReplicationController(), 'drReplication'),
    ],
    ['islandMode', auditController(new IslandModeController(), 'islandMode')],
    [
        'buildMembers',
        auditController(new BuildMembersController(), 'buildMembers'),
    ],
    [
        'gitProviders',
        merge(
            auditController(
                new GitProviderConnectionsController(),
                'gitProviders'
            ),
            auditController(new PreviewsController(), 'gitProviders'),
            auditController(new PreviewProtectionController(), 'gitProviders'),
            auditController(new GitProviderWebhooksController(), 'gitProviders')
        ),
    ],
])

/** Namespaces still undeclared, with why. Closing one means auditing its controller here and deleting the entry. */
const PENDING = new Map<string, string>()

const mesh = auditController(new MeshViewController(), 'mesh')

describe('fleet authz declarations', () => {
    it('declares access on every procedure it mounts', () => {
        const undeclared = [...converted.values(), mesh].flatMap(
            (audit) => audit.undeclared
        )
        expect(undeclared).toEqual([])
    })

    it('covers every converted namespace with a real declaration', () => {
        for (const [name, audit] of converted) {
            expect(audit.declared.length, name).toBeGreaterThan(0)
            // Peer-served routes (previews, deployment rules) are declared delegated: the BFF decides.
            expect(audit.deferred, name).toEqual([])
            for (const entry of audit.publicSurface) {
                expect(entry.reason.trim(), `${name}:${entry.path}`).not.toBe(
                    ''
                )
            }
        }
        // The surface that is deliberately open: each entry names the credential or status it answers for.
        expect(
            [...converted].flatMap(([name, audit]) =>
                audit.publicSurface.map((entry) => `${name}:${entry.path}`)
            )
        ).toEqual([
            'platform:platform.register',
            'platform:platform.heartbeat',
            'platform:platform.state',
            'providers:providers.receive',
            'providers:providers.receiveGitlab',
            'statusChecks:statusChecks.publicView',
            'gitProviders:gitProviders.webhook',
        ])
        // `mesh` is the separate router; every procedure declares, and the invite preview is the only public one.
        expect(mesh.declared).toHaveLength(14)
        expect(mesh.publicSurface.map((entry) => entry.path)).toEqual([
            'mesh.describeAdmission',
        ])
    })

    it('keeps the converted surface whole: a dropped method fails here before the boot does', () => {
        expect(
            [...converted].map(([name, audit]) => [name, audit.declared.length])
        ).toEqual([
            ['cluster', 36],
            ['clusterSetup', 7],
            ['cloud', 15],
            ['nodes', 14],
            ['previews', 3],
            ['platform', 12],
            ['providerSchema', 8],
            ['providers', 47],
            ['reachability', 17],
            ['secrets', 4],
            ['ingress', 25],
            ['statusChecks', 4],
            ['acmeHttp01', 7],
            ['failoverExecution', 10],
            ['nodeTelemetry', 3],
            ['registryMutations', 13],
            ['schemaCompatibility', 7],
            ['safeFaultDrills', 7],
            ['driftReconciliation', 9],
            ['drReplication', 10],
            ['islandMode', 5],
            ['buildMembers', 1],
            // 9 connection procedures + 3 previews + 3 protection bindings + 1 public webhook.
            ['gitProviders', 31],
        ])
    })

    it('gates every probe as a read, never as a mutate', () => {
        // `refreshCertificates` only probes and refreshes the inventory rows: it must not need `edge:manage`.
        expect(
            readDeclarationViolations(
                requiredPermissions(
                    controllerDeclarations(
                        new ReachabilityController(),
                        'reachability'
                    )
                )
            )
        ).toEqual([])
    })

    it('accounts for every namespace the service binds', () => {
        const namespaces = Object.keys(fleetServiceContract).sort()
        expect([...converted.keys(), ...PENDING.keys()].sort()).toEqual(
            namespaces
        )
    })
})
