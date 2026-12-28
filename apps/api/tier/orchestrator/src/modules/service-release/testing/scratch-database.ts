import { randomUUID } from 'node:crypto'

import { Effect } from 'effect'

import {
    ensureServiceDatabase,
    quoteIdentifier,
    sqlClientOf,
} from '../service-database'

import type { ServiceDatabaseSetup } from '../service-database'
import { withEffectDatabase } from './effect-database'

/**
 * A throwaway role + database created through the real `ensureServiceDatabase`
 * path, so an integration spec exercises the same DDL the orchestrator runs.
 *
 * `drop()` is best-effort in scope, strict in cleanup: it terminates the
 * database's backends, drops the database and the role (IF EXISTS), and never
 * echoes a password if a statement fails.
 */
export type ScratchServiceDatabase = {
    readonly role: string
    readonly database: string
    readonly password: string
    /** Admin credentials against the scratch database (for inspection). */
    readonly databaseUrl: string
    /** The scratch role's credentials against the scratch database. */
    readonly serviceUrl: string
    readonly drop: () => Promise<void>
}

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error)

/** Strip the known password and any `scheme://user:password@` credentials from a message. */
const redactSecrets = (text: string, password: string): string => {
    const withoutPassword =
        password.length === 0 ? text : text.split(password).join('***')
    return withoutPassword.replace(/(:\/\/[^:/@\s]+:)[^@\s]+(@)/gu, '$1***$2')
}

/**
 * Create a uniquely named role + database on `adminUrl` via `ensureServiceDatabase`.
 *
 * The caller owns the result and MUST call `drop()`: every path that created
 * something attempts to remove it, including a partial failure in creation.
 */
export const createScratchServiceDatabase = async (
    adminUrl: string
): Promise<ScratchServiceDatabase> => {
    let admin: URL
    try {
        admin = new URL(adminUrl)
    } catch {
        throw new Error('The admin database URL is not a valid URL.')
    }

    const suffix = randomUUID().replaceAll('-', '').slice(0, 12)
    const setup: ServiceDatabaseSetup = {
        role: `deployer_it_role_${suffix}`,
        database: `deployer_it_db_${suffix}`,
        password: randomUUID().replaceAll('-', ''),
    }

    const databaseUrl = new URL(admin)
    databaseUrl.pathname = `/${setup.database}`
    const serviceUrl = new URL(databaseUrl)
    serviceUrl.username = setup.role
    serviceUrl.password = setup.password

    const drop = async (): Promise<void> => {
        try {
            await Effect.runPromise(
                withEffectDatabase('scratch-database-drop', adminUrl, (database) => {
                    const client = sqlClientOf(database)
                    return Effect.gen(function* () {
                        yield* client.query(
                            'SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()',
                            [setup.database]
                        )
                        yield* client.query(
                            `DROP DATABASE IF EXISTS ${quoteIdentifier(setup.database)}`
                        )
                        yield* client.query(
                            `DROP ROLE IF EXISTS ${quoteIdentifier(setup.role)}`
                        )
                    })
                })
            )
        } catch (error: unknown) {
            throw new Error(
                `Could not drop scratch database "${setup.database}": ${redactSecrets(messageOf(error), setup.password)}`,
                { cause: error }
            )
        }
    }

    try {
        await Effect.runPromise(
            withEffectDatabase('scratch-database-create', adminUrl, (database) =>
                ensureServiceDatabase(sqlClientOf(database), setup)
            )
        )
    } catch (error: unknown) {
        await drop().catch(() => undefined)
        throw new Error(
            `Could not create scratch database "${setup.database}" as role "${setup.role}": ${redactSecrets(messageOf(error), setup.password)}`,
            { cause: error }
        )
    }

    return {
        role: setup.role,
        database: setup.database,
        password: setup.password,
        databaseUrl: databaseUrl.toString(),
        serviceUrl: serviceUrl.toString(),
        drop,
    }
}
