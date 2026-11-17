/**
 * Per-preview database branching (FEAT-009 / IDEA-047).
 *
 * Turns the manifest's database strategy into ONE decision per preview run:
 * reuse the staging database, create an empty database, create one from a
 * schema, or restore the latest completed backup into a preview database.
 *
 * Pure by design: it takes the backup rows the caller already read and a
 * schema REF (never SQL or credentials). The plan carries ownership metadata
 * so teardown can remove exactly the databases this run created, and an
 * `EnvLink` REF instead of a connection string — a plaintext `DATABASE_URL`
 * never enters a plan.
 */
import { createHash } from 'node:crypto'

import type { ManagedDatabaseEngine } from '@deployer/contracts-entities'

/** The backup fields branching reads (subset of `DatabaseBackupExecution`). */
export type DatabaseBranchBackup = {
    readonly id: string
    readonly status: 'running' | 'succeeded' | 'failed'
    readonly storageKey: string | null
    readonly startedAt: Date
    readonly finishedAt: Date | null
}

/** How a preview dependency's data is seeded. */
export type SeedPolicy = 'none' | 'schema' | 'latest-backup'

/** Fields a link may reference; `password` is a ref, never a value. */
export type EnvRefField =
    'url' | 'host' | 'port' | 'database' | 'username' | 'password'

/** One env var of the dependent service, pointing at another dependency. */
export type EnvLink = {
    readonly envVar: string
    /** Dependency (service name) the env var points at. */
    readonly from: string
    readonly field: EnvRefField
}

export type DatabaseBranchStrategy =
    | 'reuse-staging'
    | 'create-empty'
    | 'create-seeded'
    | 'restore-latest-backup'
    | 'external'

/**
 * Quota cost per strategy: a restore copies data, a seed runs a schema.
 * Reuse and external consume nothing the platform owns.
 */
export const DATABASE_BRANCH_QUOTA_UNITS: Readonly<
    Record<DatabaseBranchStrategy, number>
> = Object.freeze({
    'reuse-staging': 0,
    'create-empty': 1,
    'create-seeded': 2,
    'restore-latest-backup': 3,
    external: 0,
})

export type DatabaseBranchInput = {
    runId: string
    /** Dependency service id; names and sources are derived from it. */
    dependencyId: string
    /** Service name shown in the link REF. */
    dependencyName: string
    engine: ManagedDatabaseEngine
    strategy: DatabaseBranchStrategy
    /** Environment the instance lives in (reuse) or the preview run targets. */
    environment: string
    /** Environments a preview may attach to; `production` is always refused. */
    allowedEnvironments?: readonly string[]
    /** Required for `create-seeded`: a reference to the schema/init script. */
    schema?: { readonly ref: string }
    /** Backups of the dependency's database; the newest usable one wins. */
    backups?: readonly DatabaseBranchBackup[]
    limits?: {
        readonly maxQuotaUnits?: number
        /** Quota already spent by the run (other dependencies, other modes). */
        readonly alreadyUsed?: number
    }
}

export type DatabaseBranchSource =
    | { readonly kind: 'staging' }
    | { readonly kind: 'schema'; readonly ref: string }
    | {
          readonly kind: 'backup'
          readonly backupId: string
          readonly storageKey: string | null
      }
    | { readonly kind: 'empty' }
    | { readonly kind: 'external' }

export type DatabaseBranchPlan = {
    action: 'reuse' | 'create' | 'link'
    seed: SeedPolicy
    /** Name of the created database; null for reuse/link and for `redis`. */
    databaseName: string | null
    /** Ownership metadata: only `owner === runId` is torn down with the run. */
    ownership: {
        readonly owner: string | null
        readonly teardown: 'on-run-destroy' | 'never'
    }
    source: DatabaseBranchSource
    /** Env REF the dependent service receives; never a connection string. */
    link: EnvLink
    quotaUnits: number
}

export type DatabaseBranchIssueCode =
    | 'unsafe_environment'
    | 'no_schema'
    | 'no_backup'
    | 'backup_not_restorable'
    | 'quota_exceeded'

export type DatabaseBranchIssue = {
    readonly code: DatabaseBranchIssueCode
    readonly detail: string
}

export type DatabaseBranchResult =
    | { ok: true; plan: DatabaseBranchPlan }
    | { ok: false; issues: DatabaseBranchIssue[] }

/** Engines where a database NAME exists (redis uses a numeric index). */
const NAMED_DATABASE_ENGINES: ReadonlySet<ManagedDatabaseEngine> = new Set([
    'postgres',
    'mysql',
    'mariadb',
    'mongodb',
])

/**
 * Deterministic per-run database name: the same (run, dependency) always maps
 * to the same database, so a redeploy reattaches instead of creating another.
 */
export function previewDatabaseName(
    runId: string,
    dependencyId: string
): string {
    const slug =
        dependencyId
            .replace(/[^a-zA-Z0-9]/g, '')
            .slice(0, 12)
            .toLowerCase() || 'db'
    const digest = createHash('sha256')
        .update(`${runId}:${dependencyId}`)
        .digest('hex')
        .slice(0, 8)
    return `pv_${slug}_${digest}`
}

/** A preview never attaches to production data; other allow-listed envs are fine. */
function isUnsafeEnvironment(
    environment: string,
    allowed: readonly string[] | undefined
): boolean {
    if (environment === 'production') return true
    return allowed !== undefined && !allowed.includes(environment)
}

/** Newest SUCCEEDED backup that actually has an artifact to restore. */
function usableBackup(
    backups: readonly DatabaseBranchBackup[]
): DatabaseBranchBackup | null {
    const succeeded = backups
        .filter((b) => b.status === 'succeeded')
        .sort(
            (a, b) =>
                (b.finishedAt ?? b.startedAt).getTime() -
                (a.finishedAt ?? a.startedAt).getTime()
        )
    return succeeded.find((b) => b.storageKey !== null) ?? null
}

export function planDatabaseBranch(
    input: DatabaseBranchInput
): DatabaseBranchResult {
    const issues: DatabaseBranchIssue[] = []
    const { strategy } = input

    if (isUnsafeEnvironment(input.environment, input.allowedEnvironments)) {
        issues.push({
            code: 'unsafe_environment',
            detail: `preview run "${input.runId}" may not attach to database environment "${input.environment}"`,
        })
    }

    const quotaUnits = DATABASE_BRANCH_QUOTA_UNITS[strategy]
    const max = input.limits?.maxQuotaUnits
    if (
        max !== undefined &&
        (input.limits?.alreadyUsed ?? 0) + quotaUnits > max
    ) {
        issues.push({
            code: 'quota_exceeded',
            detail: `database branch needs ${String(quotaUnits)} unit(s), ${String((input.limits?.alreadyUsed ?? 0) + quotaUnits)} over the limit of ${String(max)}`,
        })
    }

    const link: EnvLink = {
        envVar: 'DATABASE_URL',
        from: input.dependencyName,
        field: 'url',
    }

    if (issues.length > 0) return { ok: false, issues }

    const created = (
        source: DatabaseBranchSource,
        seed: SeedPolicy
    ): DatabaseBranchPlan => ({
        action: 'create',
        seed,
        databaseName: NAMED_DATABASE_ENGINES.has(input.engine)
            ? previewDatabaseName(input.runId, input.dependencyId)
            : null,
        ownership: { owner: input.runId, teardown: 'on-run-destroy' },
        source,
        link,
        quotaUnits,
    })

    switch (strategy) {
        case 'reuse-staging':
            return {
                ok: true,
                plan: {
                    action: 'reuse',
                    seed: 'none',
                    databaseName: null,
                    ownership: { owner: null, teardown: 'never' },
                    source: { kind: 'staging' },
                    link,
                    quotaUnits,
                },
            }

        case 'external':
            return {
                ok: true,
                plan: {
                    action: 'link',
                    seed: 'none',
                    databaseName: null,
                    ownership: { owner: null, teardown: 'never' },
                    source: { kind: 'external' },
                    link,
                    quotaUnits,
                },
            }

        case 'create-empty':
            return { ok: true, plan: created({ kind: 'empty' }, 'none') }

        case 'create-seeded': {
            const ref = input.schema?.ref
            if (ref === undefined || ref.length === 0) {
                return {
                    ok: false,
                    issues: [
                        {
                            code: 'no_schema',
                            detail: `dependency "${input.dependencyId}" is seeded from a schema but the manifest provides none`,
                        },
                    ],
                }
            }
            return {
                ok: true,
                plan: created({ kind: 'schema', ref }, 'schema'),
            }
        }

        case 'restore-latest-backup': {
            const backups = input.backups ?? []
            const backup = usableBackup(backups)
            if (backup === null) {
                const completed = backups.some((b) => b.status === 'succeeded')
                return {
                    ok: false,
                    issues: [
                        completed
                            ? {
                                  code: 'backup_not_restorable',
                                  detail: `dependency "${input.dependencyId}" has a completed backup without a stored artifact`,
                              }
                            : {
                                  code: 'no_backup',
                                  detail: `dependency "${input.dependencyId}" has no completed backup to restore`,
                              },
                    ],
                }
            }
            return {
                ok: true,
                plan: created(
                    {
                        kind: 'backup',
                        backupId: backup.id,
                        storageKey: backup.storageKey,
                    },
                    'latest-backup'
                ),
            }
        }
    }
}
