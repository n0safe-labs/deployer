import { describe, expect, it } from 'vitest'

import {
    authorizationMatrix,
    controllerDeclarations,
    matrixViolations,
} from '@deployer/nest-effect'

import { ClusterController } from '@/modules/cluster/controllers/cluster.controller'
import { CloudController } from '@/modules/cloud/controllers/cloud.controller'
import { EnrollmentController } from '@/modules/enrollment/enrollment.controller'
import { FleetController } from '@/modules/fleet/controllers/fleet.controller'
import { MeshViewController } from '@/modules/mesh-view/mesh-view.controller'
import { PlatformManagedWebController } from '@/modules/platform/controllers/platform-managed-web.controller'
import { PlatformController } from '@/modules/platform/controllers/platform.controller'
import { ProviderSchemaController } from '@/modules/provider-schema/controllers/provider-schema.controller'
import { GitHubAppsController } from '@/modules/providers/code/github/controllers/github-account.controller'
import { GithubWebhooksController } from '@/modules/providers/code/github/controllers/github.webhooks.controller'
import { GitlabAppsController } from '@/modules/providers/code/gitlab/controllers/gitlab-account.controller'
import { GitlabWebhooksController } from '@/modules/providers/code/gitlab/controllers/gitlab.webhooks.controller'
import { CloudflareController } from '@/modules/providers/dns/cloudflare/controllers/cloudflare.controller'
import { DnsProvidersController } from '@/modules/providers/dns/shared/controllers/dns-providers.controller'
import { ReachabilityController } from '@/modules/reachability/controllers/reachability.controller'
import { SecretInventoryController } from '@/modules/secrets/secret-inventory.controller'

/**
 * The fleet controller authorization matrix (`SEC-038`, `SEC-098`).
 *
 * Same rule as identity's matrix: every MUTATING declaration must refuse `viewer` and `user`, the two roles every
 * signed-in account can hold. The decision is the real `decide` through the real catalog capabilities — never a name
 * comparison — so this file cannot disagree with the gate.
 *
 * `SEC-098` asks for the areas a mistaken grant would hurt most; they are called out by name below, so removing every
 * declaration from one of them fails here instead of making the matrix quietly smaller.
 */
const CONTROLLERS: readonly [object, string][] = [
    [new ClusterController(), 'cluster'],
    [new CloudController(), 'cloud'],
    [new EnrollmentController(), 'enrollment'],
    [new FleetController(), 'fleet'],
    [new MeshViewController(), 'mesh'],
    [new PlatformController(), 'platform'],
    [new PlatformManagedWebController(), 'platformWeb'],
    [new ProviderSchemaController(), 'providerSchema'],
    [new GitHubAppsController(), 'github'],
    [new GithubWebhooksController(), 'githubWebhooks'],
    [new GitlabAppsController(), 'gitlab'],
    [new GitlabWebhooksController(), 'gitlabWebhooks'],
    [new CloudflareController(), 'cloudflare'],
    [new DnsProvidersController(), 'dnsProviders'],
    [new ReachabilityController(), 'reachability'],
    [new SecretInventoryController(), 'secretInventory'],
]

const declarations = CONTROLLERS.flatMap(([instance, prefix]) =>
    controllerDeclarations(instance, prefix)
)

/** The areas the design names explicitly (`SEC-098`): a controller prefix that declares nothing is a gap, not a pass. */
const NAMED_AREAS = [
    'reachability',
    'dnsProviders',
    'cloudflare',
    'mesh',
] as const

describe('fleet authorization matrix (SEC-038)', () => {
    it('finds declarations to check', () => {
        expect(declarations.length).toBeGreaterThan(50)
    })

    it('refuses viewer and user on every mutating declaration', () => {
        expect(matrixViolations(authorizationMatrix(declarations))).toEqual([])
    })

    it('has mutating rows, so the matrix is not empty by accident', () => {
        expect(authorizationMatrix(declarations).length).toBeGreaterThan(20)
    })

    it('the guard fails a fixture that lets a viewer mutate, instead of passing everything', () => {
        expect(
            matrixViolations([
                {
                    path: 'cluster.operate',
                    permissions: ['cluster:operate'],
                    reachableBy: ['viewer'],
                },
            ])
        ).toEqual([
            'cluster.operate is reachable by viewer via cluster:operate',
        ])
    })
})

describe('named area matrix: reachability, DNS, Cloudflare, mesh (SEC-098)', () => {
    for (const area of NAMED_AREAS) {
        it(`${area} declares its access and is clean for the baseline roles`, () => {
            const areaDeclarations = declarations.filter(({ path }) =>
                path.startsWith(`${area}.`)
            )
            expect(areaDeclarations.length).toBeGreaterThan(0)
            expect(
                matrixViolations(authorizationMatrix(areaDeclarations))
            ).toEqual([])
        })
    }
})
