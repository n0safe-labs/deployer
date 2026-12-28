import { randomUUID } from 'node:crypto'

import { Logger } from '@nestjs/common'
import { Context } from 'effect'

import { runPromiseUnwrapped } from '@n0safe-labs/effect-core'

import {
    MANAGED_POSTGRES_IMAGE,
    MANAGED_POSTGRES_PORT,
    makePostgresProvisioner,
} from '@deployer/docker'
import type { DockerEngineShape, PostgresIdentity } from '@deployer/docker'

import type { OrchestrationStreamService } from '@/modules/setup-progress/services/orchestration-stream.service'

import {
    redactDatabaseUrl,
    redactSecrets,
    secretsOf,
} from './install-job.redact'
import { InstallTimeline } from './install-job.timeline'

/** A string-keyed view of an environment, so a spec can pass its own. */
export type EnvSource = Readonly<Record<string, string | undefined>>

/** The install, in one object. Held for the duration of ONE call, then dropped. */
export interface InstallJobRunInput {
    /** The database the job installs into (already resolved, see `resolveInstallDatabaseUrl`). */
    readonly databaseUrl: string
    readonly adminName: string
    readonly adminEmail: string
    /** Memory only: never logged, persisted, or placed in an error. */
    readonly adminPassword: string
    /** Reported on the `completed` event; a fresh UUID when the caller has none. */
    readonly nodeId?: string
}

/** What a successful install run produced. Held until the handover can mark it done. */
export interface InstallJobResult {
    readonly nodeId: string
    readonly databaseUrl: string
}

/** Direct provisioning work run by the orchestrator for a local install. */
export interface LocalInstallWork {
    /** Apply the global ops baseline and converge/migrate the split service databases. */
    readonly migrate: () => Promise<void>
    /** Seed the first administrator into `identity_db`. */
    readonly seed: () => Promise<void>
}

/** The install failed. `message` has been through the redactor. */
export class InstallJobFailed extends Error {
    override readonly name = 'InstallJobFailed'

    constructor(message: string) {
        super(message)
    }
}

/** A failure's words, whatever its shape (a domain error exposes `publicMessage()`). */
function describeFailure(error: unknown): string {
    if (typeof error === 'object' && error !== null) {
        const publicMessage = (error as { publicMessage?: unknown })
            .publicMessage
        if (typeof publicMessage === 'function') {
            const message: unknown = (publicMessage as () => unknown).call(
                error
            )
            if (typeof message === 'string' && message !== '') return message
        }
        if (error instanceof Error && error.message !== '') return error.message
    }
    return String(error)
}

/**
 * Runs the local install in-process: the global ops baseline, the split
 * service databases and the first administrator, on the operator's six-step
 * timeline. There is no one-shot container and no API round-trip.
 *
 * ── THE ADMIN PASSWORD ───────────────────────────────────────────────────────
 * It enters through the caller's input and stays in memory. Every string that
 * leaves this class (the thrown reason, the logs, the stream events) passes
 * through `redactSecrets` with the admin password and the database password.
 * The input is not stored on the instance.
 *
 * ── WHERE THE PROGRESS GOES ──────────────────────────────────────────────────
 * Each step status and log line becomes a stream event through
 * `OrchestrationStreamService.forward`. `runLocalProvisioning` leaves
 * `register_node` and `finalize` to `complete()`, which the handover calls once
 * the node is configured and the ingress has converged.
 */
class InstallJobServiceImpl {
    private readonly logger = new Logger('InstallJobService')

    /** `step_detail` definitions are announced once; a retry would only duplicate them. */
    private announced = false

    /**
     * The timeline of the latest successful run.
     *
     * `completed` is NOT emitted by `runLocalProvisioning`: the job only
     * provisions the database. The node is marked configured and the ingress is
     * swapped by the handover afterwards, so a terminal emitted here would tell
     * the operator "setup complete" while the platform is still unreachable.
     * `complete()` emits it at the end, after those steps.
     */
    private lastTimeline: InstallTimeline | null = null

    constructor(
        private readonly docker: DockerEngineShape,
        private readonly orchestration: OrchestrationStreamService['Service'],
        private readonly source: EnvSource = process.env
    ) {}

    /**
     * Provision the platform's own Postgres and return its URL.
     *
     * The wizard's third answer is "provision a database for me": the gate then
     * persists `databaseUrl = null`, so the handover calls this before the
     * migrations run. The boot authority holds the engine and the same
     * `PostgresProvisioner` the API's global-db supervisor uses, so the database
     * the operator asked for is created here, on the platform overlay.
     *
     * The password comes from the caller and is DERIVED, not generated: Postgres
     * keeps the one it was initialised with, so a new value on a retry fails every
     * authentication against the very data directory the first attempt created.
     */
    async ensureDatabase(password: string): Promise<string> {
        const prefix = this.source.DEPLOYER_PREFIX?.trim()
        const scope = prefix === undefined || prefix === '' ? null : prefix
        const identity: PostgresIdentity = {
            databaseName: 'deployer',
            username: 'deployer',
            password,
            image: MANAGED_POSTGRES_IMAGE,
        }
        const provisioner = makePostgresProvisioner(this.docker)
        await runPromiseUnwrapped(provisioner.ensureOverlay(scope))
        const spec = await runPromiseUnwrapped(
            provisioner.ensure({ prefix: scope, identity })
        )
        this.logger.log(
            `Provisioned the platform Postgres (${spec.name}) for the install`
        )
        return `postgresql://${identity.username}:${identity.password}@${spec.name}:${String(MANAGED_POSTGRES_PORT)}/${identity.databaseName}`
    }

    /**
     * Run the local install in-process: the global ops baseline, all split
     * service databases and the identity admin, on the same six-step timeline.
     */
    async runLocalProvisioning(
        input: InstallJobRunInput,
        work: LocalInstallWork
    ): Promise<InstallJobResult> {
        const secrets = secretsOf(input)
        const redact = (text: string): string => redactSecrets(text, secrets)
        const timeline = new InstallTimeline((event) => {
            this.orchestration.forward(event)
        })
        this.lastTimeline = timeline
        if (!this.announced) {
            timeline.stepDetails()
            this.announced = true
        }
        timeline.begin()

        try {
            timeline.setStatus('provision_database', 'in_progress')
            timeline.log(
                'provision_database',
                `Using the database at ${redactDatabaseUrl(input.databaseUrl)}`
            )
            timeline.setStatus('provision_database', 'completed')

            timeline.setStatus('ensure_empty', 'in_progress')
            timeline.log(
                'ensure_empty',
                'Converging the split service databases idempotently'
            )
            timeline.setStatus('ensure_empty', 'completed')

            timeline.setStatus('run_migrations', 'in_progress')
            timeline.log(
                'run_migrations',
                'Applying the global ops baseline and split service migrations…'
            )
            await work.migrate()
            timeline.setStatus('run_migrations', 'completed')

            timeline.setStatus('seed_initial_data', 'in_progress')
            timeline.log(
                'seed_initial_data',
                'Creating the first administrator in identity_db…'
            )
            await work.seed()
            timeline.setStatus('seed_initial_data', 'completed')

            const result: InstallJobResult = {
                nodeId: input.nodeId ?? randomUUID(),
                databaseUrl: redactDatabaseUrl(input.databaseUrl),
            }
            this.logger.log('The local install finished')
            return result
        } catch (error: unknown) {
            const failure =
                error instanceof InstallJobFailed
                    ? error
                    : new InstallJobFailed(redact(describeFailure(error)))
            timeline.failFallback(failure.message)
            this.logger.error(`The local install failed: ${failure.message}`)
            throw failure
        }
    }

    /**
     * Emit the terminal `completed`, after the node is configured and the
     * ingress has converged.
     *
     * Idempotent: a retried handover that reaches success twice must not append
     * a second terminal. A caller that never ran a provisioning run (a restart)
     * has no timeline and simply gets nothing.
     */
    complete(result: InstallJobResult): void {
        const timeline = this.lastTimeline
        if (timeline === null) return
        timeline.setStatus('register_node', 'in_progress')
        timeline.log('register_node', 'This node is recorded as configured')
        timeline.setStatus('register_node', 'completed')
        timeline.setStatus('finalize', 'in_progress')
        timeline.log('finalize', 'Setup is complete')
        timeline.setStatus('finalize', 'completed')
        timeline.completed(result)
        this.lastTimeline = null
        this.logger.log('Setup completion reported to the operator')
    }
}

/** The tag: what a module provides and a consumer asks for (`InstallJobService["Service"]` is its type). */
export class InstallJobService extends Context.Service<
    InstallJobService,
    InstallJobServiceImpl
>()('orchestrator/InstallJobService') {
    static readonly live = InstallJobServiceImpl
}
