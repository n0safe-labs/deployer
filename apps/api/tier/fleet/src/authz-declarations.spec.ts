import { readdirSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { fleetServiceContract } from '@deployer/fleet-contracts'
import {
    auditController,
    controllerDeclarations,
    type AccessAudit,
} from '@deployer/nest-effect'
import { MeshController as CoreMeshController } from '@deployer/shared/core/modules/mesh/controllers/mesh.controller'
import {
    readDeclarationViolations,
    requiredPermissions,
} from '@deployer/shared/core/authz/declaration-rules'

import { CloudController } from './modules/cloud/controllers/cloud.controller'
import { ClusterController } from './modules/cluster/controllers/cluster.controller'
import { FleetController } from './modules/fleet/controllers/fleet.controller'
import { InternalReadsInternalController } from './modules/internal-reads/controllers/internal-reads-internal.controller'
import { InternalWritesInternalController } from './modules/internal-writes/controllers/internal-writes-internal.controller'
import { GitProviderConnectionsController } from './modules/git-providers/controllers/git-provider-connections.controller'
import { GitProviderWebhooksController } from './modules/git-providers/previews/controllers/git-provider-webhooks.controller'
import { PreviewsController } from './modules/git-providers/previews/controllers/previews.controller'
import { IngressController } from './modules/ingress/controllers/ingress.controller'
import { MeshViewController } from './modules/mesh-view/mesh-view.controller'
import { PlatformManagedWebController } from './modules/platform/controllers/platform-managed-web.controller'
import { PlatformController } from './modules/platform/controllers/platform.controller'
import { ProviderSchemaController } from './modules/provider-schema/controllers/provider-schema.controller'
import { GitHubAppsController } from './modules/providers/code/github/controllers/github-account.controller'
import { GithubWebhooksController } from './modules/providers/code/github/controllers/github.webhooks.controller'
import { PreviewController } from './modules/providers/code/github/controllers/preview.controller'
import { GitlabAppsController } from './modules/providers/code/gitlab/controllers/gitlab-account.controller'
import { GitlabWebhooksController } from './modules/providers/code/gitlab/controllers/gitlab.webhooks.controller'
import { CloudflareController } from './modules/providers/dns/cloudflare/controllers/cloudflare.controller'
import { DnsProvidersController } from './shared/dns/controllers/dns-providers.controller'
import { RegistriesController } from './modules/providers/registry/controllers/registries.controller'
import { ReachabilityController } from './modules/reachability/controllers/reachability.controller'
import { SecretInventoryController } from './modules/secrets/secret-inventory.controller'
import { StatusChecksController } from './modules/status-checks/controllers/status-checks.controller'
import { EnrollmentController } from './modules/enrollment/enrollment.controller'
import { EventsController } from './modules/events/events.controller'
import { AppInstancesInternalController } from './modules/platform/controllers/app-instances-internal.controller'
import { BitbucketAppsController } from './modules/providers/code/bitbucket/controllers/bitbucket-account.controller'
import { BitbucketRepositoriesController } from './modules/providers/code/bitbucket/controllers/bitbucket-repositories.controller'
import { BitbucketWebhooksController } from './modules/providers/code/bitbucket/controllers/bitbucket.webhooks.controller'
import { GiteaAppsController } from './modules/providers/code/gitea/controllers/gitea-account.controller'
import { GiteaRepositoriesController } from './modules/providers/code/gitea/controllers/gitea-repositories.controller'
import { GiteaWebhooksController } from './modules/providers/code/gitea/controllers/gitea.webhooks.controller'
import { GithubDeploymentRulesController } from './modules/providers/code/github/controllers/github-deployment-rules.controller'
import { GithubDeploymentRulesInternalController } from './modules/providers/code/github/controllers/github-deployment-rules.internal.controller'
import { WorkerTasksController } from './modules/worker-tasks/controllers/worker-tasks.controller'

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
            auditController(new RegistriesController(), 'providers'),
            auditController(new BitbucketAppsController(), 'providers'),
            auditController(new BitbucketRepositoriesController(), 'providers'),
            auditController(new BitbucketWebhooksController(), 'providers'),
            auditController(new GiteaAppsController(), 'providers'),
            auditController(new GiteaRepositoriesController(), 'providers'),
            auditController(new GiteaWebhooksController(), 'providers'),
            auditController(new GithubDeploymentRulesController(), 'providers')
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
    [
        'gitProviders',
        merge(
            auditController(
                new GitProviderConnectionsController(),
                'gitProviders'
            ),
            auditController(new PreviewsController(), 'gitProviders'),
            auditController(new GitProviderWebhooksController(), 'gitProviders')
        ),
    ],
])

/** Namespaces still undeclared, with why. Closing one means auditing its controller here and deleting the entry. */
const PENDING = new Map<string, string>()

const mesh = auditController(new MeshViewController(), 'mesh')

/**
 * Separate-contract controllers mounted by fleet: enrollment, event-sync, peer-only internal contracts, and the
 * shared mesh controller from `MeshCoreModule`. They are audited alongside the namespaces above but are not part of
 * `fleetServiceContract`, so they live outside the namespace accounting map.
 */
const extra = new Map<string, AccessAudit>([
    ['enrollment', auditController(new EnrollmentController(), 'enrollment')],
    ['events', auditController(new EventsController(), 'events')],
    [
        'internal',
        merge(
            auditController(new AppInstancesInternalController(), 'internal'),
            auditController(
                new GithubDeploymentRulesInternalController(),
                'internal'
            ),
            auditController(new WorkerTasksController(), 'internal'),
            auditController(new InternalReadsInternalController(), 'internal'),
            auditController(new InternalWritesInternalController(), 'internal')
        ),
    ],
    ['sharedMesh', auditController(new CoreMeshController(), 'coreMesh')],
])

const allGroups = new Map<string, AccessAudit>([
    ...converted,
    ['mesh', mesh],
    ...extra,
])

/** Every fleet-owned controller file discovered under `src`; new files fail the coverage guard until added here. */
const auditedControllerFiles = [
    'modules/cloud/controllers/cloud.controller.ts',
    'modules/cluster/controllers/cluster.controller.ts',
    'modules/enrollment/enrollment.controller.ts',
    'modules/events/events.controller.ts',
    'modules/fleet/controllers/fleet.controller.ts',
    'modules/git-providers/controllers/git-provider-connections.controller.ts',
    'modules/git-providers/previews/controllers/git-provider-webhooks.controller.ts',
    'modules/git-providers/previews/controllers/previews.controller.ts',
    'modules/ingress/controllers/ingress.controller.ts',
    'modules/internal-reads/controllers/internal-reads-internal.controller.ts',
    'modules/internal-writes/controllers/internal-writes-internal.controller.ts',
    'modules/mesh-view/mesh-view.controller.ts',
    'modules/platform/controllers/app-instances-internal.controller.ts',
    'modules/platform/controllers/platform-managed-web.controller.ts',
    'modules/platform/controllers/platform.controller.ts',
    'modules/provider-schema/controllers/provider-schema.controller.ts',
    'modules/providers/code/bitbucket/controllers/bitbucket-account.controller.ts',
    'modules/providers/code/bitbucket/controllers/bitbucket-repositories.controller.ts',
    'modules/providers/code/bitbucket/controllers/bitbucket.webhooks.controller.ts',
    'modules/providers/code/gitea/controllers/gitea-account.controller.ts',
    'modules/providers/code/gitea/controllers/gitea-repositories.controller.ts',
    'modules/providers/code/gitea/controllers/gitea.webhooks.controller.ts',
    'modules/providers/code/github/controllers/github-account.controller.ts',
    'modules/providers/code/github/controllers/github-deployment-rules.controller.ts',
    'modules/providers/code/github/controllers/github-deployment-rules.internal.controller.ts',
    'modules/providers/code/github/controllers/github.webhooks.controller.ts',
    'modules/providers/code/github/controllers/preview.controller.ts',
    'modules/providers/code/gitlab/controllers/gitlab-account.controller.ts',
    'modules/providers/code/gitlab/controllers/gitlab.webhooks.controller.ts',
    'modules/providers/dns/cloudflare/controllers/cloudflare.controller.ts',
    'modules/providers/registry/controllers/registries.controller.ts',
    'modules/reachability/controllers/reachability.controller.ts',
    'modules/secrets/secret-inventory.controller.ts',
    'modules/status-checks/controllers/status-checks.controller.ts',
    'modules/worker-tasks/controllers/worker-tasks.controller.ts',
    'shared/dns/controllers/dns-providers.controller.ts',
]

describe('fleet authz declarations', () => {
    it('declares access on every procedure it mounts', () => {
        const undeclared = [...allGroups.values()].flatMap(
            (audit) => audit.undeclared
        )
        expect(undeclared).toEqual([])
        const ambiguous = [...allGroups.values()].flatMap(
            (audit) => audit.ambiguous
        )
        expect(ambiguous).toEqual([])
    })

    it('walks every controller file fleet mounts under src', () => {
        const discovered = (
            readdirSync(import.meta.dirname, { recursive: true }) as string[]
        )
            .filter((file) => file.endsWith('.controller.ts'))
            .map((file) => file.split(path.sep).join('/'))
            .sort()
        expect(discovered).toEqual([...auditedControllerFiles].sort())
        // 36 fleet-owned controllers + the shared MeshController (8 procedures).
        expect(
            [...allGroups.values()].reduce(
                (total, audit) => total + audit.declared.length,
                0
            )
        ).toBe(272)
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
            'providers:providers.receiveBitbucket',
            'providers:providers.receiveGitea',
            'statusChecks:statusChecks.publicView',
            'gitProviders:gitProviders.webhook',
        ])
        // `mesh` is the separate router; every procedure declares, and the invite preview is the only public one.
        expect(mesh.declared).toHaveLength(14)
        expect(mesh.publicSurface.map((entry) => entry.path)).toEqual([
            'mesh.describeAdmission',
        ])
    })

    it('keeps every audited group declared and every delegated/public reason non-empty', () => {
        for (const [name, audit] of allGroups) {
            expect(audit.declared.length, name).toBeGreaterThan(0)
            expect(audit.undeclared, name).toEqual([])
            expect(audit.ambiguous, name).toEqual([])
            for (const entry of audit.delegated) {
                expect(entry.reason.trim(), `${name}:${entry.path}`).not.toBe(
                    ''
                )
            }
            for (const entry of audit.publicSurface) {
                expect(entry.reason.trim(), `${name}:${entry.path}`).not.toBe(
                    ''
                )
            }
        }
        expect(
            [...allGroups].flatMap(([name, audit]) =>
                audit.publicSurface.map((entry) => `${name}:${entry.path}`)
            )
        ).toEqual([
            'platform:platform.register',
            'platform:platform.heartbeat',
            'platform:platform.state',
            'providers:providers.receive',
            'providers:providers.receiveGitlab',
            'providers:providers.receiveBitbucket',
            'providers:providers.receiveGitea',
            'statusChecks:statusChecks.publicView',
            'gitProviders:gitProviders.webhook',
            'mesh:mesh.describeAdmission',
            'enrollment:enrollment.describe',
            'enrollment:enrollment.enroll',
            'sharedMesh:coreMesh.ping',
        ])
    })

    it('has no fleet-owned deferred procedures; only the shared MeshController exception is deferred', () => {
        const deferred = [...allGroups].flatMap(([name, audit]) =>
            audit.deferred.map((entry) => `${name}:${entry}`)
        )
        // Every mounted fleet controller, including shared MeshController.getNodeConfig,
        // now declares access statically; no deferred procedures remain.
        expect(deferred).toEqual([])
        for (const [name, audit] of [...converted, ['mesh', mesh] as const]) {
            expect(audit.deferred, name).toEqual([])
        }
        expect(extra.get('enrollment')?.deferred).toEqual([])
        expect(extra.get('events')?.deferred).toEqual([])
        expect(extra.get('internal')?.deferred).toEqual([])
    })

    it('keeps the converted surface whole: a dropped method fails here before the boot does', () => {
        expect(
            [...converted].map(([name, audit]) => [name, audit.declared.length])
        ).toEqual([
            ['cluster', 33],
            ['cloud', 13],
            ['nodes', 12],
            ['previews', 3],
            ['platform', 10],
            ['providerSchema', 8],
            // Existing 47 + Bitbucket 9 + Gitea 8 + GitHub deployment rules 4.
            ['providers', 68],
            ['reachability', 17],
            ['secrets', 4],
            ['ingress', 25],
            ['statusChecks', 4],
            // 9 connection procedures + 3 previews + 1 public webhook.
            ['gitProviders', 13],
        ])
        expect(
            [...extra].map(([name, audit]) => [name, audit.declared.length])
        ).toEqual([
            ['enrollment', 2],
            ['events', 3],
            ['internal', 35],
            ['sharedMesh', 8],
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
