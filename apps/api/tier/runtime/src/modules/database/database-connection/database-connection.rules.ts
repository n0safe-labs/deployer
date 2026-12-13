import type { ManagedDatabaseEngine } from '@deployer/contracts-entities'
import type {
    DatabaseConnectionHelper,
    DatabaseConnectionHelperCommand,
} from '@deployer/runtime-contracts'

import { databaseConnectionTemplate } from '../managed-database/managed-database.rules'

const PLACEHOLDER_NOTE =
    'Replace <password> in the snippet with the value from the one-time connection reveal. The API never stores the password in this helper.'

/**
 * POSIX single-quoting. The snippet is copied into a shell, so a `'` in a
 * generated user/database name must not end the quoted value.
 */
export function shellQuote(value: string): string {
    return `'${value.replaceAll("'", `'\\''`)}'`
}

/**
 * The `.env` block. The discrete variables exist because the MySQL and
 * MariaDB clients do not accept a URI, and because a database URL alone is not
 * enough to fill an application's environment.
 */
function envSnippet(input: {
    readonly urlTemplate: string
    readonly host: string
    readonly port: number
    readonly databaseName: string
    readonly username: string
}): string {
    return [
        `DATABASE_URL=${shellQuote(input.urlTemplate)}`,
        `DATABASE_HOST=${shellQuote(input.host)}`,
        `DATABASE_PORT=${shellQuote(String(input.port))}`,
        `DATABASE_NAME=${shellQuote(input.databaseName)}`,
        `DATABASE_USER=${shellQuote(input.username)}`,
        "DATABASE_PASSWORD='<password>'",
    ].join('\n')
}

function commandsFor(
    engine: ManagedDatabaseEngine
): DatabaseConnectionHelperCommand[] {
    switch (engine) {
        case 'postgres':
            return [
                {
                    id: 'psql',
                    label: 'psql',
                    command: 'psql "$DATABASE_URL"',
                },
            ]
        case 'mysql':
            return [
                {
                    id: 'mysql',
                    label: 'mysql',
                    command:
                        'MYSQL_PWD="$DATABASE_PASSWORD" mysql -h "$DATABASE_HOST" -P "$DATABASE_PORT" -u "$DATABASE_USER" "$DATABASE_NAME"',
                },
            ]
        case 'mariadb':
            return [
                {
                    id: 'mariadb',
                    label: 'mariadb',
                    command:
                        'MYSQL_PWD="$DATABASE_PASSWORD" mariadb -h "$DATABASE_HOST" -P "$DATABASE_PORT" -u "$DATABASE_USER" "$DATABASE_NAME"',
                },
            ]
        case 'mongodb':
            return [
                {
                    id: 'mongosh',
                    label: 'mongosh',
                    command: 'mongosh "$DATABASE_URL"',
                },
            ]
        case 'redis':
            return [
                {
                    id: 'redis-cli',
                    label: 'redis-cli',
                    command: 'redis-cli -u "$DATABASE_URL"',
                },
            ]
    }
}

/**
 * A read-only helper: it receives the row's non-secret fields, never the
 * decrypted password. The URL is built by the same function as the one-shot
 * reveal, with `<password>` in place of the encoded secret.
 */
export function buildDatabaseConnectionHelper(input: {
    readonly engine: ManagedDatabaseEngine
    readonly host: string
    readonly port: number
    readonly databaseName: string
    readonly username: string
    readonly publicPort: number | null
}): DatabaseConnectionHelper {
    const urlTemplate = databaseConnectionTemplate(input)
    return {
        engine: input.engine,
        host: input.host,
        port: input.port,
        database: input.databaseName,
        username: input.username,
        publicPort: input.publicPort,
        urlTemplate,
        envSnippet: envSnippet({ ...input, urlTemplate }),
        commands: commandsFor(input.engine),
        note: PLACEHOLDER_NOTE,
    }
}
