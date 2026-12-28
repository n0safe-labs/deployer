import { Effect } from 'effect'

import {
    LocalDatabaseError,
    platformSecretRingOf,
    type NodeConfigRecordStore,
    type NodeConfigRepositoryShape,
    type NodeConfigRow,
} from '@deployer/node-state'

import type { NodeSecretsProjectionReader } from './node-secrets-projection'

const readOnly = (operation: string): LocalDatabaseError =>
    new LocalDatabaseError({
        operation: `node secrets projection ${operation}`,
        reason: 'projection source is read-only',
    })

const overlayAdminTokens = (
    row: NodeConfigRow,
    admin: NodeConfigRow | null
): NodeConfigRow => {
    if (admin === null) return row
    return {
        ...row,
        peerServiceToken: admin.peerServiceToken ?? row.peerServiceToken,
        peerServiceTokenExpiresAt:
            admin.peerServiceTokenExpiresAt ?? row.peerServiceTokenExpiresAt,
        swarmConfig:
            row.swarmConfig === null
                ? null
                : {
                      ...row.swarmConfig,
                      joinToken:
                          admin.swarmConfig?.joinToken ??
                          row.swarmConfig.joinToken,
                  },
    }
}

export type ProjectionNodeConfigRepositoryOptions = {
    /** Admin-backed agent record; fills token fields the projection omits and accepts writes. */
    readonly records?: NodeConfigRecordStore
}

/**
 * The projection-only node config: reads come from the agent's file and writes fail closed.
 *
 * With an admin-backed `records` store the projection stays authoritative for its fields, the record
 * supplies the credentials the projection intentionally omits, and `upsert` goes through the agent;
 * the repository still has no LocalDatabase collaborator, so it can never touch SQLite or mint a secret.
 */
export class ProjectionNodeConfigRepository implements NodeConfigRepositoryShape {
    constructor(
        private readonly reader: NodeSecretsProjectionReader,
        private readonly options: ProjectionNodeConfigRepositoryOptions = {}
    ) {}

    find(): ReturnType<NodeConfigRepositoryShape['find']> {
        return this.reader.read().pipe(
            Effect.flatMap((result) => {
                if (result.kind !== 'found') {
                    return Effect.fail(
                        new LocalDatabaseError({
                            operation: 'read node secrets projection',
                            reason: 'projection file is missing',
                        })
                    )
                }
                const records = this.options.records
                if (records === undefined) return Effect.succeed(result.row)
                return records.read().pipe(
                    Effect.orElseSucceed(() => null),
                    Effect.map((admin) => overlayAdminTokens(result.row, admin))
                )
            })
        )
    }

    upsert(
        data: Parameters<NodeConfigRepositoryShape['upsert']>[0]
    ): ReturnType<NodeConfigRepositoryShape['upsert']> {
        const records = this.options.records
        if (records === undefined) return Effect.fail(readOnly('write'))
        return records
            .write(data)
            .pipe(
                Effect.flatMap((row) =>
                    row === null
                        ? Effect.fail(readOnly('write'))
                        : Effect.succeed(row)
                )
            )
    }

    getPlatformSecret(): ReturnType<
        NodeConfigRepositoryShape['getPlatformSecret']
    > {
        return this.find().pipe(
            Effect.map((row) => row?.platformSecret ?? null)
        )
    }

    ensurePlatformSecret(
        _seed?: string | null
    ): ReturnType<NodeConfigRepositoryShape['ensurePlatformSecret']> {
        if (this.options.records === undefined) {
            return Effect.fail(readOnly('ensure platform secret'))
        }
        return this.find().pipe(
            Effect.flatMap((row) => {
                const secret = row?.platformSecret
                return secret !== null && secret !== undefined && secret !== ''
                    ? Effect.succeed(secret)
                    : Effect.fail(readOnly('ensure platform secret'))
            })
        )
    }

    platformSecretRing(): ReturnType<
        NodeConfigRepositoryShape['platformSecretRing']
    > {
        return this.find().pipe(Effect.map(platformSecretRingOf))
    }

    rotatePlatformSecret(): ReturnType<
        NodeConfigRepositoryShape['rotatePlatformSecret']
    > {
        return Effect.fail(readOnly('rotate platform secret'))
    }

    retirePlatformSecret(
        _generation: number
    ): ReturnType<NodeConfigRepositoryShape['retirePlatformSecret']> {
        return Effect.fail(readOnly('retire platform secret'))
    }

    adoptPlatformSecretRing(
        _ring: Parameters<
            NodeConfigRepositoryShape['adoptPlatformSecretRing']
        >[0]
    ): ReturnType<NodeConfigRepositoryShape['adoptPlatformSecretRing']> {
        return Effect.fail(readOnly('adopt platform secret ring'))
    }

    updateMeshPeers(
        _peerUrls: string[]
    ): ReturnType<NodeConfigRepositoryShape['updateMeshPeers']> {
        return Effect.fail(readOnly('update mesh peers'))
    }
}
