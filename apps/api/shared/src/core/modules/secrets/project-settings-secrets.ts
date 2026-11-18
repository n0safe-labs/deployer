import {
    decryptSecret,
    encryptSecret,
    isSealedValue,
} from '@deployer/nest-schema/codecs/codec-registry'
import type { PgQueryable } from '@deployer/nest-schema/codecs/reseal'

/**
 * PROJ-022: the two secrets that live in `projects.settings` JSONB.
 *
 * ── WHY PER-FIELD AND NOT A SEALED DOCUMENT ─────────────────────────────────
 * `projects.settings` is a free-form blob that several config updaters merge into
 * with one `settings = settings || $patch` statement (the fix that stopped lost
 * updates). Sealing the whole column (`encryptedJson`) would move the merge inside
 * the codec and break every other key's writer, and it needs a migration. Sealing
 * only the SECRET VALUES keeps the column shape, the SQL merge and the entity
 * types intact: the codec's own envelope goes where the plaintext used to be.
 *
 * ── MIGRATION-SAFE ──────────────────────────────────────────────────────────
 * Reads are unchanged on purpose: nothing consumes these values (`getSecurityConfig`
 * reports `has*` booleans), and a pre-seal row keeps its plaintext string, which
 * still answers "is it set". `sealStoredProjectSettingsSecrets` is the one-time
 * sweep that rewrites those rows through the same codec; the operator runs it with
 * the existing `reseal-secrets` command.
 *
 * ── WRITE-ONLY ──────────────────────────────────────────────────────────────
 * There is deliberately no `open...` for the API: PROJ-009 made the security
 * config read return `null` + `has*`, and keeping the stored value sealed means a
 * read path that forgets to mask still cannot leak it. A future consumer (a
 * traefik basic-auth middleware, the webhook verifier) opens the field through
 * `decryptSecret` at the codec, exactly like every other encrypted column.
 */
export const PROJECT_SETTINGS_SECRET_KEYS = [
    'webhookSecret',
    'basicAuthPassword',
] as const

/**
 * Seal every plaintext value among the secret keys, returning a copy (or the SAME
 * object when there was nothing to seal, so an unrelated settings patch does not
 * allocate and does not touch the codec).
 *
 * Idempotent: a value already in the codec's sealed form is left byte-for-byte, so
 * re-writing a row that carries a round-tripped secret cannot double-encrypt it.
 */
export function sealProjectSettingsSecrets<T extends object>(
    settings: T | null | undefined
): T | null | undefined {
    if (settings === null || settings === undefined) return settings

    const stored = settings as Record<string, unknown>
    let sealed: Record<string, unknown> | null = null
    for (const key of PROJECT_SETTINGS_SECRET_KEYS) {
        const value = stored[key]
        if (
            typeof value !== 'string' ||
            value.length === 0 ||
            isSealedValue(value)
        ) {
            continue
        }
        sealed ??= { ...stored }
        sealed[key] = encryptSecret(value)
    }
    return sealed === null ? settings : (sealed as T)
}

export type ProjectSettingsSecretsReport = {
    readonly dryRun: boolean
    readonly scanned: number
    /** Rows whose settings value would be (dry run) or was rewritten. */
    readonly rewritten: number
    /** Rows that could not be opened (a key generation that is gone, or tampered). Left untouched. */
    readonly failed: readonly string[]
    /** Rows another writer changed between read and write; picked up by a re-run. */
    readonly conflicts: number
}

const BATCH = 200

/** `ARRAY['webhookSecret','basicAuthPassword']` — built from constants, never from input. */
const KEY_ARRAY = `ARRAY[${PROJECT_SETTINGS_SECRET_KEYS.map((key) => `'${key}'`).join(',')}]`

type StoredSettings = Record<string, unknown>

function parseSettings(text: unknown): StoredSettings | null {
    if (typeof text !== 'string' || text.length === 0) return null
    try {
        const parsed: unknown = JSON.parse(text)
        if (
            typeof parsed !== 'object' ||
            parsed === null ||
            Array.isArray(parsed)
        ) {
            return null
        }
        return parsed as StoredSettings
    } catch {
        return null
    }
}

/**
 * Re-seal every value among the secret keys, sealed or not, under the CURRENT key
 * generation: an unsealed value is plaintext to migrate, a sealed one is opened and
 * sealed again so a rotated key generation is picked up (the job `--to-current` does
 * for whole encrypted columns). A value that cannot be opened is reported and left.
 */
function resealAllSecrets(settings: StoredSettings): StoredSettings {
    const next = { ...settings }
    for (const key of PROJECT_SETTINGS_SECRET_KEYS) {
        const value = next[key]
        if (typeof value !== 'string' || value.length === 0) continue
        const plaintext = isSealedValue(value) ? decryptSecret(value) : value
        next[key] = encryptSecret(plaintext)
    }
    return next
}

/**
 * The pre-seal plaintext migration (PROJ-022), called by `reseal-secrets`.
 *
 * Keyset-paginated and compare-and-set on the whole `settings` document, so a
 * concurrent config edit is never overwritten (the row is simply picked up by a
 * re-run). Never logs or returns a value: only the row id.
 */
export async function sealStoredProjectSettingsSecrets(
    pg: PgQueryable,
    options: { readonly dryRun: boolean; readonly batchSize?: number }
): Promise<ProjectSettingsSecretsReport> {
    const batch = options.batchSize ?? BATCH
    let scanned = 0
    let rewritten = 0
    let conflicts = 0
    const failed: string[] = []
    let after: string | null = null

    for (;;) {
        const { rows } = await pg.query(
            `SELECT id::text AS id, settings::text AS settings FROM projects ` +
                `WHERE settings ?| ${KEY_ARRAY} ` +
                `AND ($1::text IS NULL OR id::text > $1::text) ` +
                `ORDER BY id::text LIMIT $2`,
            [after, batch]
        )
        if (rows.length === 0) break

        for (const row of rows) {
            const id = String(row.id)
            after = id
            scanned++

            const settings = parseSettings(row.settings)
            if (settings === null) {
                failed.push(id)
                continue
            }

            let next: StoredSettings
            try {
                next = resealAllSecrets(settings)
            } catch {
                failed.push(id)
                continue
            }

            // A row whose secret keys are all empty has nothing to migrate.
            if (JSON.stringify(next) === JSON.stringify(settings)) continue

            if (options.dryRun) {
                rewritten++
                continue
            }

            const { rows: updated } = await pg.query(
                `UPDATE projects SET settings = $1::jsonb ` +
                    `WHERE id = $2::uuid AND settings = $3::jsonb ` +
                    `RETURNING 1 AS ok`,
                [JSON.stringify(next), id, JSON.stringify(settings)]
            )
            if (updated.length > 0) rewritten++
            else conflicts++
        }

        if (rows.length < batch) break
    }

    return { dryRun: options.dryRun, scanned, rewritten, failed, conflicts }
}
