import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

import { Database } from 'bun:sqlite'

import {
    LocalDatabase,
    NodeConfigRepository,
    type NewNodeConfigRow,
    type NodeConfigRepositoryShape,
    type PlatformSecretRing,
} from '@deployer/node-state'

export type LocalState = {
    readonly repository: NodeConfigRepositoryShape
    readonly close: () => void
}

/**
 * Opens the node's SQLite file and builds the config repository over it.
 *
 * The CLI is read-only here: status/doctor must answer before the schema has
 * ever been migrated, so a missing table is handled by `NodeConfigRepository`
 * (it reports no row) rather than by running migrations. It opens the driver
 * directly so this read does not run the package's lifecycle/log path.
 */
export function openLocalState(databasePath: string): LocalState {
    mkdirSync(dirname(databasePath), { recursive: true })
    const client = new Database(databasePath)
    client.run('PRAGMA journal_mode = WAL;')
    client.run('PRAGMA busy_timeout = 15000;')
    const database = new LocalDatabase.live(client)
    return {
        repository: new NodeConfigRepository.live(database),
        close: () => {
            client.close()
        },
    }
}

/**
 * The repository the CLI provides at boot.
 *
 * `--help`, `version` and `login` must not create or open the node database, so
 * the handle is opened on the first read. A process that never reads node state
 * never touches the file.
 */
export class LazyNodeConfigRepository implements NodeConfigRepositoryShape {
    private state: LocalState | undefined

    constructor(private readonly databasePath: string) {}

    private get repository(): NodeConfigRepositoryShape {
        this.state ??= openLocalState(this.databasePath)
        return this.state.repository
    }

    close(): void {
        this.state?.close()
        this.state = undefined
    }

    find(): ReturnType<NodeConfigRepositoryShape['find']> {
        return this.repository.find()
    }

    upsert(
        data: Omit<NewNodeConfigRow, 'id'>
    ): ReturnType<NodeConfigRepositoryShape['upsert']> {
        return this.repository.upsert(data)
    }

    getPlatformSecret(): ReturnType<
        NodeConfigRepositoryShape['getPlatformSecret']
    > {
        return this.repository.getPlatformSecret()
    }

    ensurePlatformSecret(
        seed?: string | null
    ): ReturnType<NodeConfigRepositoryShape['ensurePlatformSecret']> {
        return this.repository.ensurePlatformSecret(seed)
    }

    platformSecretRing(): ReturnType<
        NodeConfigRepositoryShape['platformSecretRing']
    > {
        return this.repository.platformSecretRing()
    }

    rotatePlatformSecret(): ReturnType<
        NodeConfigRepositoryShape['rotatePlatformSecret']
    > {
        return this.repository.rotatePlatformSecret()
    }

    retirePlatformSecret(
        generation: number
    ): ReturnType<NodeConfigRepositoryShape['retirePlatformSecret']> {
        return this.repository.retirePlatformSecret(generation)
    }

    adoptPlatformSecretRing(
        ring: PlatformSecretRing
    ): ReturnType<NodeConfigRepositoryShape['adoptPlatformSecretRing']> {
        return this.repository.adoptPlatformSecretRing(ring)
    }

    updateMeshPeers(
        peerUrls: string[]
    ): ReturnType<NodeConfigRepositoryShape['updateMeshPeers']> {
        return this.repository.updateMeshPeers(peerUrls)
    }
}
