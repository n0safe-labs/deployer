import { sql } from 'drizzle-orm'
import { Effect } from 'effect'

import { SEALED_VALUE_PREFIX } from '@deployer/schema/codecs/codec-registry'
import {
    countStoredKeys,
    findEncryptedColumns,
    PgResealStore,
    type EncryptedColumnTarget,
    type PgQueryable,
    type StoredKeyReport,
} from '@deployer/schema/codecs/reseal'
import * as globalSchema from '@deployer/schema/global'

import {
    storage,
    type DatabaseShape,
    type StorageFailure,
} from '../database/storage'

/**
 * How many stored values sit under each key generation, across every encrypted column of the shared database.
 *
 * It lives here and not in a service because the question is cross-cutting by nature: the encrypted columns belong to several
 * services (provider credentials, environment variables, webhooks, …), and a service may not read tables it does not own. The
 * reseal command does the same sweep for the same reason. Columns are found by probing the schema, so one added later is
 * counted without anyone listing it; and only COUNTS are read, never a value.
 */
export function storedSecretsReport(
    pool: PgQueryable
): Promise<StoredKeyReport> {
    return countStoredKeys(
        new PgResealStore(pool),
        findEncryptedColumns(globalSchema).targets
    )
}

const quoteIdent = (name: string): string => `"${name.replaceAll('"', '""')}"`

/** Count-by-key SQL, matching `PgResealStore.countByKey` in `@deployer/schema`. */
function countByKeySql(target: EncryptedColumnTarget): string {
    const column = quoteIdent(target.column)
    const col = target.type === 'jsonb' ? `(${column} #>> '{}')` : column
    // A jsonb column never holds the legacy form: its pre-codec rows are objects.
    const legacy =
        target.type === 'jsonb'
            ? 'FALSE'
            : `${col} ~ '^[0-9a-f]{64}:[0-9a-f]{32}:[0-9a-f]{32}:[0-9a-f]{2,}$'`
    const table =
        target.schema === undefined
            ? quoteIdent(target.table)
            : `${quoteIdent(target.schema)}.${quoteIdent(target.table)}`
    return (
        `SELECT CASE ` +
        `WHEN ${col} LIKE '${SEALED_VALUE_PREFIX}%' THEN coalesce(substring(${col} from '"kid":"([^"]+)"'), 'sealed-unknown') ` +
        `WHEN ${legacy} THEN 'legacy' ` +
        `ELSE 'plaintext' END AS key, count(*)::int AS n ` +
        `FROM ${table} WHERE ${col} IS NOT NULL AND ${col} <> '' GROUP BY 1`
    )
}

/**
 * The same report, over one owning service's schema. Each service scans only the encrypted columns it owns.
 * Counts only, never values.
 */
export function storedSecretsReportForSchema(
    database: DatabaseShape,
    schema: Record<string, unknown>
): Effect.Effect<StoredKeyReport, StorageFailure> {
    return storage(database, (db) =>
        Effect.gen(function* () {
            const columns: {
                table: string
                column: string
                byKey: Record<string, number>
            }[] = []
            const totals: Record<string, number> = {}
            for (const target of findEncryptedColumns(schema).targets) {
                const rows = yield* db.execute<{ key: string; n: number }>(
                    sql.raw(countByKeySql(target)),
                    'objects'
                )
                const byKey: Record<string, number> = Object.fromEntries(
                    rows.map((row): [string, number] => [
                        String(row.key),
                        Number(row.n),
                    ])
                )
                columns.push({
                    table: target.table,
                    column: target.column,
                    byKey,
                })
                for (const [key, count] of Object.entries(byKey)) {
                    totals[key] = (totals[key] ?? 0) + count
                }
            }
            return { columns, totals }
        })
    )
}
