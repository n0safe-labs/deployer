import { describe, expect, it } from 'vitest'

import { fleetServiceContract } from '@deployer/fleet-contracts'
import { auditController } from '@deployer/nest-effect'

import { ClusterController } from './modules/cluster/controllers/cluster.controller'
import { FleetController } from './modules/fleet/controllers/fleet.controller'
import { MeshViewController } from './modules/mesh-view/mesh-view.controller'
import { SecretInventoryController } from './modules/secrets/secret-inventory.controller'

/**
 * Every procedure this service exposes declares what it requires (`AUTHZ-012`, `SEC-064`).
 *
 * The declarations moved out of the contracts and into the controllers; this walks the controllers the service mounts and
 * fails when one is added without a declaration. The permission each one names is covered by the catalog's own tests; the
 * audit here is about the *presence* of a decision, which is what a new route silently drops.
 */

/**
 * Namespaces already converted: the declaration is in the controller and the contract carries none.
 * `mesh` is not part of `fleetServiceContract` (it is a separate router), so it is audited but not counted there.
 */
const converted = new Map<string, ReturnType<typeof auditController>>([
    ['cluster', auditController(new ClusterController(), 'cluster')],
    ['nodes', auditController(new FleetController(), 'nodes')],
    ['secrets', auditController(new SecretInventoryController(), 'secrets')],
])

/** Namespaces still undeclared, with why. Closing one means auditing its controller here and deleting the entry. */
const PENDING = new Map<string, string>([
    [
        'platform',
        'app instances: register/heartbeat are credential-gated, the console routes need a mapping decision',
    ],
    [
        'providerSchema',
        'static provider/builder schemas the UI renders from; `registry:read` is the likely answer',
    ],
    [
        'providers',
        'code + DNS + GitHub app providers: `registry:*` for code, `dns.provider:*` for DNS, GitHub apps unclassified',
    ],
    [
        'reachability',
        'edge/network configuration: `edge:read`/`edge:manage` is the likely answer, plus `mesh:operate` for revoke',
    ],
])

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
            expect(audit.publicSurface, name).toEqual([])
            expect(audit.deferred, name).toEqual([])
        }
        // `mesh` is the separate router; its six procedures all declare too.
        expect(mesh.declared).toHaveLength(6)
    })

    it('keeps the converted surface whole: a dropped method fails here before the boot does', () => {
        expect(
            [...converted].map(([name, audit]) => [name, audit.declared.length])
        ).toEqual([
            ['cluster', 27],
            ['nodes', 11],
            ['secrets', 4],
        ])
    })

    it('accounts for every namespace the service binds', () => {
        const namespaces = Object.keys(fleetServiceContract).sort()
        expect([...converted.keys(), ...PENDING.keys()].sort()).toEqual(
            namespaces
        )
    })
})
