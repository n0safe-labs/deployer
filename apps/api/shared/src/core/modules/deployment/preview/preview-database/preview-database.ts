/**
 * PROJ-164 — the executors of a per-preview database branch, as PURE values.
 *
 * `db-branching.ts` decides (reuse / create-empty / create-seeded / restore /
 * link). This module turns the decision into the exact Postgres work, so the
 * runtime only has to run it:
 *
 *  - `empty` and `schema` create a NEW database from `template0`; nothing is
 *    copied through the source database except its schema (`pg_dump --schema-only`).
 *  - `latest-backup` restores the encrypted artifact the backup service wrote.
 *  - drop is only ever emitted for a name this run created.
 *
 * Every name is validated before it reaches a shell or a quoted identifier: a
 * pinned resource id comes from a caller, and a preview must never be able to
 * turn one into SQL or shell injection.
 *
 * Postgres only. A database engine with no equivalent (mysql, redis…) is
 * refused by the runtime service, not silently treated as Postgres.
 */

/** `none` = an empty database; the two seeded forms copy data/schema. */
export type PreviewDatabaseSeed = 'none' | 'schema' | 'latest-backup'

/** What the run does to the database it creates. */
export type PreviewDatabaseSeedStrategy = 'empty' | 'schema' | 'latest-backup'

/** A Postgres database name that is also safe as an unquoted shell argument. */
const PREVIEW_DATABASE_NAME = /^[a-z_][a-z0-9_]{0,62}$/

export function isPreviewDatabaseName(name: string): boolean {
    return PREVIEW_DATABASE_NAME.test(name)
}

/** Validates a name; throws because callers hand it straight to a command. */
export function assertPreviewDatabaseName(name: string): string {
    if (!isPreviewDatabaseName(name)) {
        throw new Error(
            `"${name}" is not a safe preview database name (lowercase a-z, 0-9 and _, at most 63 characters)`
        )
    }
    return name
}

/** Quoted identifier for the DDL statements (the name is already validated). */
export function quotePreviewDatabase(name: string): string {
    return `"${assertPreviewDatabaseName(name)}"`
}

/** `none` means "create it empty"; the seeded forms name themselves. */
export function previewDatabaseSeedStrategy(
    seed: PreviewDatabaseSeed
): PreviewDatabaseSeedStrategy {
    return seed === 'none' ? 'empty' : seed
}

/** A command for `docker exec`: the argv, plus the optional stdin it writes. */
export type PreviewDatabaseCommand = {
    readonly cmd: readonly string[]
    readonly input?: string
}

/**
 * psql reading the statement from stdin. The database name is never embedded in
 * the argv, so no shell quoting is involved for the DDL; the container's own
 * `POSTGRES_USER` is the credential, exactly as the backup service does it.
 */
const PSQL_MAINTENANCE: readonly string[] = [
    'sh',
    '-c',
    'exec psql -U "$POSTGRES_USER" -d postgres -v ON_ERROR_STOP=1',
]

export function previewDatabaseCreateCommand(
    databaseName: string
): PreviewDatabaseCommand {
    return {
        cmd: PSQL_MAINTENANCE,
        input: `CREATE DATABASE ${quotePreviewDatabase(databaseName)} TEMPLATE template0;`,
    }
}

/**
 * `DROP DATABASE … WITH (FORCE)` (Postgres 13+) terminates the preview's own
 * connections. It is only ever called for a name this run created.
 */
export function previewDatabaseDropCommand(
    databaseName: string
): PreviewDatabaseCommand {
    return {
        cmd: PSQL_MAINTENANCE,
        input: `DROP DATABASE IF EXISTS ${quotePreviewDatabase(databaseName)} WITH (FORCE);`,
    }
}

/** Schema only: the source's structure, with no rows. */
export function previewDatabaseSchemaCopyCommand(
    databaseName: string
): readonly string[] {
    const name = assertPreviewDatabaseName(databaseName)
    return [
        'sh',
        '-c',
        `pg_dump -U "$POSTGRES_USER" --schema-only --no-owner --no-privileges -d "$POSTGRES_DB" | psql -U "$POSTGRES_USER" -d "${name}" -v ON_ERROR_STOP=1`,
    ]
}

/**
 * Restores a custom-format dump from stdin. The artifact is base64 because the
 * exec channel transports text; decoding happens in the container.
 */
export function previewDatabaseRestoreCommand(
    databaseName: string
): readonly string[] {
    const name = assertPreviewDatabaseName(databaseName)
    return [
        'sh',
        '-c',
        `base64 -d | pg_restore -U "$POSTGRES_USER" --no-owner --no-privileges -d "${name}"`,
    ]
}

/**
 * Whether the run must create a database for this dependency. Only an OWNED
 * resource may be created, and a seeded dependency is a database by definition
 * (`kind` is the explicit signal a resolver can add for the empty strategy).
 */
export function shouldProvisionPreviewDatabase(input: {
    readonly owned: boolean
    readonly kind: 'service' | 'database'
    readonly seed: PreviewDatabaseSeed
}): boolean {
    return input.owned && (input.kind === 'database' || input.seed !== 'none')
}
