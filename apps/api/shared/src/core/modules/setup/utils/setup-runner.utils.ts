import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { Cause, Effect } from 'effect'

import type { SetupStepId } from '@deployer/contracts-entities'

import { SetupStepTracker } from '../services/setup-step-tracker/setup-step-tracker'

/**
 * Re-export of the step tracker so callers can import the full
 * "run a step" surface from one place. Avoids needing to know the
 * service-internal file layout.
 */
export { SetupStepTracker }

/**
 * A closure that the local/remote services receive from the
 * orchestration layer. It is bound to a specific run and pushes
 * events through the core event service.
 *
 * The closure is the only thing that needs to know about the
 * `progress` channel of the event service. The services themselves
 * stay pure: they only call `emit(snapshotEvent)` or
 * `emit(logEvent)` after updating the tracker.
 */
export type EmitEvent = (
    event: import('@deployer/contracts-entities').SetupStreamEvent
) => void

/**
 * The set of step IDs the local bootstrap flow owns. Used to type
 * the local service so a typo at any call site is a compile error.
 */
export const LOCAL_STEP_IDS = [
    'provision_database',
    'ensure_empty',
    'run_migrations',
    'seed_initial_data',
    'register_node',
    'finalize',
] as const satisfies readonly SetupStepId[]

export type LocalStepId = (typeof LOCAL_STEP_IDS)[number]

/**
 * Set of step IDs the remote bootstrap flow owns. The remote flow
 * has more steps (mesh handshake, register node on the cluster, etc.)
 * — see `remote-initialization.service.ts`.
 */
export const REMOTE_STEP_IDS = [
    'agent_join',
    'provision_database',
    'ensure_empty',
    'run_migrations',
    'seed_initial_data',
    'mesh_handshake',
    'register_node',
    'finalize',
] as const satisfies readonly SetupStepId[]

export type RemoteStepId = (typeof REMOTE_STEP_IDS)[number]

/**
 * Replace the password in a postgres:// URL with `***` so it can be
 * safely logged. Returns the original string unchanged if the URL
 * can't be parsed.
 */
export function redactUrl(url: string): string {
    try {
        const parsed = new URL(url)
        if (parsed.password) parsed.password = '***'
        return parsed.toString()
    } catch {
        return url.replace(/\/\/[^@]+@/, '//***:***@')
    }
}

/**
 * Enumerate the migrations of a `drizzle-orm` ≥ 1.0 folder, in the order the
 * migrator applies them: `<timestamp>_<tag>/migration.sql` directories, sorted
 * by directory name. Loose `.sql` files are reported too, so a legacy folder
 * still lists something instead of looking empty.
 */
export function listMigrationNames(migrationsFolder: string): string[] {
    try {
        const dirs = readdirSync(migrationsFolder, { withFileTypes: true })
            .filter(
                (entry) =>
                    entry.isDirectory() &&
                    existsSync(
                        join(migrationsFolder, entry.name, 'migration.sql')
                    )
            )
            .map((entry) => entry.name)
            .sort()
        if (dirs.length > 0) return dirs
        return readdirSync(migrationsFolder)
            .filter((f) => f.endsWith('.sql'))
            .sort()
    } catch {
        return []
    }
}

/**
 * Slugify a string for use as a platform resource slug. Falls back to
 * `"resource"` if the result would be empty.
 */
export function slugify(value: string): string {
    return (
        value
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '') || 'resource'
    )
}

/**
 * Run one setup step with the automatic `step_detail` / `start` / `complete` / `fail`
 * dance. The work is an Effect, so the body can `yield*` whatever the runtime provides
 * and the failure keeps its typed error. `catchCause` reports a defect too, not just
 * an `Effect.fail`, then re-fails with the original cause.
 */
/** A step's log line, as an Effect so a body can `yield*` it like any other effectful call. */
export type StepLog = (message: string) => Effect.Effect<void>

export function runStepEffect<A, E, R>(
    tracker: SetupStepTracker,
    emit: EmitEvent,
    stepId: SetupStepId,
    title: string,
    body: (log: StepLog) => Effect.Effect<A, E, R>,
    description?: string
): Effect.Effect<A, E, R> {
    return Effect.suspend(() => {
        // Tell the UI about this step before it starts running, so it can create a placeholder task.
        emit(tracker.stepDetailEvent(stepId, title, description ?? title))
        tracker.start(stepId, title, description)
        emit(tracker.snapshot())

        const record = (line: string): void => {
            tracker.log(stepId, line)
            const event = tracker.logEvent(stepId, line)
            if (event) emit(event)
        }
        const stepLog: StepLog = (line) =>
            Effect.sync(() => {
                record(line)
            })

        return body(stepLog).pipe(
            Effect.tap(() =>
                Effect.sync(() => {
                    tracker.complete(stepId)
                    emit(tracker.snapshot())
                })
            ),
            Effect.catchCause((cause) =>
                Effect.sync(() => {
                    const error = Cause.squash(cause)
                    const message =
                        error instanceof Error ? error.message : String(error)
                    record(`❌ ${message}`)
                    tracker.fail(stepId, message)
                    emit(tracker.snapshot())
                }).pipe(Effect.andThen(Effect.failCause(cause)))
            )
        )
    })
}
