import { sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import type {
    UpgradeImage,
    UpgradePreflight,
    UpgradePreflightCheck,
} from '@deployer/bff-contracts'
import type { GlobalDatabase } from '@deployer/shared/core/modules/database/global/global-database/global-database.service'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import {
    compareUpgradeVersions,
    type UpgradeTargetRelease,
} from '../upgrade/upgrade.updates'

/**
 * The upgrade preflight.
 *
 * ── WHAT THE CONTROL PLANE CAN ACTUALLY VERIFY ─────────────────────────────
 * Two of the four checks are real here: the running version (the orchestrator
 * reports it) and the database's migration journal (this process owns the
 * database connection). The other two are NOT verifiable from the BFF: the
 * node's image store and its filesystem belong to the executor. They are
 * reported `unknown` with the exact reason, never green. `ready` therefore
 * means "nothing failed", not "everything passed".
 *
 * ── WHY THE MIGRATION CHECK COMPARES FOLDER MILLIS ─────────────────────────
 * `drizzle.__drizzle_migrations.created_at` is the migration folder's
 * `YYYYMMDDHHMMSS` prefix as epoch millis, and a release manifest's
 * `release.schema.global` is the latest folder name the target ships. Comparing
 * the two timestamps answers the only question that matters before an upgrade:
 * is the database ahead of (or behind) the release it is about to run? Equal
 * means nothing pending; target-greater means migrations apply during the
 * upgrade; target-lower means the database is newer than the release.
 */

const MIGRATION_JOURNAL = 'drizzle.__drizzle_migrations'

const TIMESTAMP_PREFIX = /^(\d{14})/

/** `YYYYMMDDHHMMSS_anything` → epoch millis, as drizzle-orm records it. */
export function migrationFolderMillis(folder: string): number | null {
    const match = TIMESTAMP_PREFIX.exec(folder.trim())
    if (match?.[1] === undefined) return null
    const value = match[1]
    const millis = Date.UTC(
        Number(value.slice(0, 4)),
        Number(value.slice(4, 6)) - 1,
        Number(value.slice(6, 8)),
        Number(value.slice(8, 10)),
        Number(value.slice(10, 12)),
        Number(value.slice(12, 14))
    )
    return Number.isFinite(millis) ? millis : null
}

export type AppliedMigrationJournal =
    | {
          readonly ok: true
          readonly applied: number
          readonly latestMillis: number | null
      }
    | { readonly ok: false; readonly reason: string }

/**
 * Read `drizzle.__drizzle_migrations` through the platform database port.
 *
 * `count(*)::int` keeps the count a number; `created_at` is a bigint the
 * driver hands back as text, so `::text` is explicit and the parse is ours.
 * A missing table (a database that has never been migrated) is reported as a
 * reason, not thrown: the preflight says the comparison is unknown.
 */
export function readAppliedMigrations(database: {
    readonly db: GlobalDatabase
}): Effect.Effect<AppliedMigrationJournal> {
    return fromAbortable(
        async (signal) => {
            signal.throwIfAborted()
            const result = await database.db.execute(sql`
                SELECT
                    count(*)::int AS applied,
                    max(created_at)::text AS latest
                FROM ${sql.raw(MIGRATION_JOURNAL)}
            `)
            const row = (
                result.rows as unknown as readonly {
                    applied: number | string
                    latest: string | null
                }[]
            )[0]
            const applied = Number(row?.applied ?? 0)
            const latest =
                row?.latest === null || row?.latest === undefined
                    ? null
                    : Number(row.latest)
            signal.throwIfAborted()
            return {
                applied: Number.isFinite(applied) ? applied : 0,
                latestMillis:
                    latest !== null && Number.isFinite(latest) ? latest : null,
            }
        },
        (cause) => (cause instanceof Error ? cause.message : String(cause))
    ).pipe(
        Effect.match({
            onFailure: (reason) => ({ ok: false as const, reason }),
            onSuccess: (journal) => ({ ok: true as const, ...journal }),
        })
    )
}

const versionCheck = (
    currentVersion: string | null,
    targetVersion: string | null
): UpgradePreflightCheck => {
    if (targetVersion === null) {
        return {
            id: 'version',
            label: 'Target version',
            outcome: 'unknown',
            detail: 'No target version is known: no release document names one and the orchestrator reports none.',
            fix: 'Pass a target version, or configure a release channel document.',
        }
    }
    if (currentVersion === null) {
        return {
            id: 'version',
            label: 'Target version',
            outcome: 'unknown',
            detail: `The target is ${targetVersion}, but the orchestrator did not report the running version.`,
            fix: 'Read the node status with the orchestrator reachable.',
        }
    }
    const comparison = compareUpgradeVersions(targetVersion, currentVersion)
    if (comparison < 0) {
        return {
            id: 'version',
            label: 'Target version',
            outcome: 'failed',
            detail: `The target (${targetVersion}) is lower than the running version (${currentVersion}); the upgrade path does not downgrade.`,
            fix: 'Choose a target at or above the running version.',
        }
    }
    if (comparison === 0) {
        return {
            id: 'version',
            label: 'Target version',
            outcome: 'ok',
            detail: `The target equals the running version (${currentVersion}); the run would reconverge the same release.`,
            fix: null,
        }
    }
    return {
        id: 'version',
        label: 'Target version',
        outcome: 'ok',
        detail: `The target (${targetVersion}) is newer than the running version (${currentVersion}).`,
        fix: null,
    }
}

const migrationsCheck = (
    targetRelease: UpgradeTargetRelease | null,
    targetVersion: string | null,
    journal: AppliedMigrationJournal
): UpgradePreflightCheck => {
    const targetSchema = targetRelease?.schemaGlobal ?? null
    const targetMillis =
        targetSchema === null ? null : migrationFolderMillis(targetSchema)

    const unknownReasons: string[] = []
    if (targetMillis === null) {
        if (targetRelease === null) {
            unknownReasons.push(
                targetVersion === null
                    ? 'No target version is known, so no target schema can be read.'
                    : `No release document on this channel names ${targetVersion}, so its schema is unknown.`
            )
        } else if (targetSchema === null) {
            unknownReasons.push(
                `The release document at ${targetRelease.url} does not record release.schema.global, so the target's migration level is unknown.`
            )
        } else {
            unknownReasons.push(
                `The target schema folder '${targetSchema}' does not start with a valid 14-digit UTC timestamp, so it cannot be ordered against the journal.`
            )
        }
    }
    if (!journal.ok) {
        unknownReasons.push(
            `The migration journal (${MIGRATION_JOURNAL}) could not be read: ${journal.reason}`
        )
    }

    if (unknownReasons.length > 0) {
        return {
            id: 'migrations',
            label: 'Database migrations',
            outcome: 'unknown',
            detail: `The target migration level cannot be compared with the applied migrations. ${unknownReasons.join(' ')}`,
            fix: 'Configure the signed release manifest (it carries release.schema.global) and check the database connection.',
        }
    }

    if (!journal.ok || targetMillis === null) {
        // Unreachable by construction; keeps the narrowing honest.
        return {
            id: 'migrations',
            label: 'Database migrations',
            outcome: 'unknown',
            detail: 'The migration comparison could not be computed.',
            fix: null,
        }
    }

    if (journal.latestMillis === null) {
        return {
            id: 'migrations',
            label: 'Database migrations',
            outcome: 'ok',
            detail: 'No migration has been applied to this database yet; migrations will apply during the upgrade.',
            fix: null,
        }
    }
    if (targetMillis > journal.latestMillis) {
        return {
            id: 'migrations',
            label: 'Database migrations',
            outcome: 'ok',
            detail: `${String(journal.applied)} migration(s) are applied; the target schema is newer, so migrations will apply during the upgrade.`,
            fix: null,
        }
    }
    if (targetMillis === journal.latestMillis) {
        return {
            id: 'migrations',
            label: 'Database migrations',
            outcome: 'ok',
            detail: `${String(journal.applied)} migration(s) are applied and the target schema matches the newest one; no migrations are pending.`,
            fix: null,
        }
    }
    return {
        id: 'migrations',
        label: 'Database migrations',
        outcome: 'failed',
        detail: `The newest applied migration is newer than the target schema (${String(journal.applied)} applied); the database is ahead of this release (a backup is newer than the target).`,
        fix: 'Upgrade to a release at or after the newest applied migration, or restore a matching backup.',
    }
}

const imagesCheck = (
    planImages: readonly UpgradeImage[] | null
): UpgradePreflightCheck => {
    if (planImages === null) {
        return {
            id: 'images',
            label: 'Node images',
            outcome: 'unknown',
            detail: 'No plan is recorded, and the control plane cannot read the node’s image store; apply refuses missing images before rolling.',
            fix: 'Plan the upgrade first; apply still verifies the images on the node before it rolls.',
        }
    }
    return {
        id: 'images',
        label: 'Node images',
        outcome: 'unknown',
        detail: `The plan carries ${String(planImages.length)} image reference(s), but the control plane cannot read the node’s image store; apply refuses missing images before rolling.`,
        fix: 'Run the CLI preflight on the node, or let apply verify the images before it rolls.',
    }
}

const diskCheck = (): UpgradePreflightCheck => ({
    id: 'disk',
    label: 'Node disk',
    outcome: 'unknown',
    detail: 'The BFF cannot read the node’s filesystem; the CLI preflight checks disk.',
    fix: 'Run `deployer upgrade --check` on the node before applying.',
})

export type BuildUpgradePreflightInput = {
    readonly currentVersion: string | null
    readonly targetVersion: string | null
    readonly targetRelease: UpgradeTargetRelease | null
    /** The images from the current plan, or null when no plan is held. */
    readonly planImages: readonly UpgradeImage[] | null
    readonly journal: AppliedMigrationJournal
    readonly checkedAt: string
}

/** The pure reduction: every check is present, including the unknown ones. */
export function buildUpgradePreflight(
    input: BuildUpgradePreflightInput
): UpgradePreflight {
    const checks = [
        versionCheck(input.currentVersion, input.targetVersion),
        migrationsCheck(
            input.targetRelease,
            input.targetVersion,
            input.journal
        ),
        imagesCheck(input.planImages),
        diskCheck(),
    ]
    return {
        ready: checks.every((check) => check.outcome !== 'failed'),
        currentVersion: input.currentVersion,
        targetVersion: input.targetVersion,
        checks,
        checkedAt: input.checkedAt,
    }
}

export type ComputeUpgradePreflightInput = Omit<
    BuildUpgradePreflightInput,
    'journal'
>

export type UpgradePreflightServiceShape = {
    readonly compute: (
        input: ComputeUpgradePreflightInput
    ) => Effect.Effect<UpgradePreflight, never, DatabasePort>
}

export class UpgradePreflightService extends Context.Service<
    UpgradePreflightService,
    UpgradePreflightServiceShape
>()('bff/UpgradePreflightService') {
    static readonly live = class UpgradePreflightServiceImpl implements UpgradePreflightServiceShape {
        compute(
            input: ComputeUpgradePreflightInput
        ): ReturnType<UpgradePreflightServiceShape['compute']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const journal = yield* readAppliedMigrations(database)
                return buildUpgradePreflight({ ...input, journal })
            })
        }
    }
}
