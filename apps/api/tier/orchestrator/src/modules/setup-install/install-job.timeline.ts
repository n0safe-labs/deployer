import type {
    SetupStepId,
    SetupStreamEvent,
} from '@deployer/contracts-entities'

import type { InstallJobLine } from './install-job.output'

/**
 * The install's six steps, in the order the old API-forwarded stream reported
 * them. SAME ids and titles, so the wizard's timeline looks the same whichever
 * process runs the install.
 *
 * Three are owned by the orchestrator (`provision_database`, `register_node`,
 * `finalize`) and three by the job; the wizard cannot tell, which is the point.
 */
const STEPS = [
    {
        id: 'provision_database',
        title: 'Set up the database',
        description: 'Using the database provided for this node',
    },
    {
        id: 'ensure_empty',
        title: 'Ensure database is empty',
        description: 'Checking that nothing has been installed there yet',
    },
    {
        id: 'run_migrations',
        title: 'Run migrations',
        description: 'Creating the platform schema',
    },
    {
        id: 'seed_initial_data',
        title: 'Initialize workspace data',
        description: 'Creating the first administrator',
    },
    {
        id: 'register_node',
        title: 'Register this node',
        description: 'Recording this node in the cluster',
    },
    {
        id: 'finalize',
        title: 'Finalize setup',
        description: 'Marking the installation as complete',
    },
] as const satisfies readonly {
    id: SetupStepId
    title: string
    description: string
}[]

export type InstallTimelineStepId = (typeof STEPS)[number]['id']

type TimelineStatus =
    | 'pending'
    | 'in_progress'
    | 'completed'
    | 'failed'
    | 'skipped'

/** Same bound as `OrchestrationStreamService.log`. */
const MAX_LOG_LINES = 500

/**
 * The install's steps as stream events.
 *
 * Events leave through `emit`, which in production is
 * `OrchestrationStreamService.forward` — the one entry that accepts every step
 * id (the typed `snapshot()`/`log()` are limited to the orchestration steps) and
 * re-stamps `seq`/`ts`, so the values written here are placeholders.
 *
 * Every snapshot carries ALL six steps with their log buffers: a snapshot is the
 * client's source of truth, so a partial one would blank the steps it omits.
 */
export class InstallTimeline {
    private readonly states = new Map<
        InstallTimelineStepId,
        { status: TimelineStatus; error: string | null }
    >()
    private readonly logs = new Map<InstallTimelineStepId, string[]>()

    constructor(
        private readonly emit: (event: SetupStreamEvent) => void,
        private readonly now: () => string = () => new Date().toISOString()
    ) {
        for (const step of STEPS)
            this.states.set(step.id, { status: 'pending', error: null })
    }

    /** `step_detail` for each step, so the wizard draws the pipeline up front. */
    stepDetails(): void {
        for (const step of STEPS) {
            this.emit({
                type: 'step_detail',
                stepId: step.id,
                title: step.title,
                description: step.description,
                seq: 0,
                ts: this.now(),
            })
        }
    }

    /** The all-pending snapshot a (re)run starts from. */
    begin(): void {
        this.emitSnapshot()
    }

    setStatus(
        id: InstallTimelineStepId,
        status: TimelineStatus,
        error: string | null = null
    ): void {
        this.states.set(id, { status, error })
        this.emitSnapshot()
    }

    log(id: InstallTimelineStepId, line: string): void {
        const buffer = this.logs.get(id) ?? []
        buffer.push(line)
        if (buffer.length > MAX_LOG_LINES)
            buffer.splice(0, buffer.length - MAX_LOG_LINES)
        this.logs.set(id, buffer)
        this.emit({ type: 'log', stepId: id, line, seq: 0, ts: this.now() })
    }

    /**
     * Make sure a failure is VISIBLE on some step: when the job died without
     * naming one (a crash, a timeout), the step that was running — else the first
     * one not yet done — is the one that stopped.
     */
    failFallback(message: string): void {
        const states = [...this.states.entries()]
        if (states.some(([, state]) => state.status === 'failed')) return
        const target =
            states.find(([, state]) => state.status === 'in_progress') ??
            states.find(([, state]) => state.status === 'pending')
        if (target !== undefined) this.setStatus(target[0], 'failed', message)
    }

    /** The terminal event the wizard waits for. */
    completed(result: {
        readonly nodeId: string
        readonly databaseUrl: string
    }): void {
        this.emit({
            type: 'completed',
            result: {
                nodeId: result.nodeId,
                strategy: 'local',
                databaseUrl: result.databaseUrl,
                completedAt: this.now(),
            },
        })
    }

    private emitSnapshot(): void {
        this.emit({
            type: 'snapshot',
            seq: 0,
            ts: this.now(),
            steps: STEPS.map((step) => {
                const state = this.states.get(step.id) ?? {
                    status: 'pending' as const,
                    error: null,
                }
                return {
                    id: step.id,
                    title: step.title,
                    status: state.status,
                    logs: [...(this.logs.get(step.id) ?? [])],
                    ...(state.error === null ? {} : { error: state.error }),
                }
            }),
        })
    }
}

/**
 * Bridge ONE parsed job line onto the timeline.
 *
 *   step  → the step's status (a `detail` becomes a log line first, so the
 *           snapshot that carries the new status already carries it; on
 *           `failed` the detail is also the step's error)
 *   log   → a log line on its step
 *   failed (terminal) → the named step, if any, is failed with the reason
 *   done  → nothing: success is decided by the exit code too, afterwards
 *
 * `redact` is applied to every string that reaches the stream.
 */
export function applyInstallLine(
    timeline: InstallTimeline,
    line: InstallJobLine,
    redact: (text: string) => string
): void {
    switch (line.type) {
        case 'step': {
            const detail =
                line.detail === undefined ? null : redact(line.detail)
            if (detail !== null) timeline.log(line.id, detail)
            timeline.setStatus(
                line.id,
                line.status,
                line.status === 'failed' ? (detail ?? 'failed') : null
            )
            return
        }
        case 'log':
            timeline.log(line.stepId, redact(line.line))
            return
        case 'failed':
            if (line.stepId !== undefined)
                timeline.setStatus(line.stepId, 'failed', redact(line.reason))
            return
        case 'done':
            return
    }
}
