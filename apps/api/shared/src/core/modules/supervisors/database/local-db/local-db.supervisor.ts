import { Effect } from 'effect'

import type { LocalDb } from '@deployer/node-state'
import {
    LOCAL_DB_SUPERVISOR_ID,
    makeLocalDbSupervisor,
    type LocalSqlite,
} from '@deployer/platform-supervisors'

import {
    buildSupervisor,
    type SupervisorEventBusFacade,
    type SupervisorRegistration,
} from '../../../supervision/index'

import type { Database as BunSqliteDatabase } from 'bun:sqlite'

export { LOCAL_DB_SUPERVISOR_ID }

export type LocalDbSupervisorDeps = {
    readonly db: LocalDb
    readonly bus: SupervisorEventBusFacade
}

/** The supervisor of the node's own SQLite file. The composition root decides whether it registers. */
export function makeLocalDbRegistration({
    db,
    bus,
}: LocalDbSupervisorDeps): SupervisorRegistration {
    // Drizzle's bun-sqlite driver exposes the underlying `bun:sqlite` Database as `$client`: the raw
    // handle for inventory and pragmas.
    const client = () =>
        (db as LocalDb & { $client: BunSqliteDatabase }).$client
    const sqlite: LocalSqlite = {
        // The driver's own error travels as the failure, so its message reaches the health detail.
        ping: Effect.try({
            try: () => {
                db.run('SELECT 1')
            },
            catch: (cause) => cause,
        }).pipe(Effect.asVoid),
        all: (sql) =>
            Effect.try({
                try: () => client().query(sql).all(),
                catch: (cause) => cause,
            }),
        get: (sql) =>
            Effect.try({
                try: () => client().query(sql).get(),
                catch: (cause) => cause,
            }),
    }
    const localDb = makeLocalDbSupervisor({ sqlite })
    return {
        supervisor: buildSupervisor(localDb.spec, bus, 'LocalDbSupervisor'),
        activate: Effect.succeed({}),
    }
}
