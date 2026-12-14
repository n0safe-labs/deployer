import { desc, eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { ingressLanePublications } from '@deployer/schema/global/traefik/index'

import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '../../database/storage'

import type { PublishedLaneDocument } from './published-ingress/published-ingress'

/**
 * Reads the active published lane documents across every environment.
 *
 * Selection (which environment is live) is a pure decision in `published-ingress.ts`; this is
 * only the data access. A missing table or a database failure is a `StorageFailure`, which the
 * configuration builder turns into "serve the static platform routes and warn" — availability,
 * never policy.
 */
export type PublishedIngressStoreShape = {
    readonly listActive: () => Effect.Effect<
        readonly PublishedLaneDocument[],
        StorageFailure,
        DatabasePort
    >
}

export class PublishedIngressStore extends Context.Service<
    PublishedIngressStore,
    PublishedIngressStoreShape
>()('shared/PublishedIngressStore') {
    static readonly live = class PublishedIngressStoreImpl implements PublishedIngressStoreShape {
        listActive(): ReturnType<PublishedIngressStoreShape['listActive']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .select()
                        .from(ingressLanePublications)
                        .where(eq(ingressLanePublications.active, true))
                        .orderBy(desc(ingressLanePublications.publishedAt))
                )
                return rows.map((row) => ({
                    envKind: row.envKind,
                    lane: row.lane,
                    hash: row.hash,
                    document: row.document,
                    publishedAt: row.publishedAt,
                }))
            })
        }
    }
}
