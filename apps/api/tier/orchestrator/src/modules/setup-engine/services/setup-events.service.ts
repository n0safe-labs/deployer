import { Logger } from '@nestjs/common'
import { Context } from 'effect'
import {
    Observable,
    ReplaySubject,
    Subject,
    concat,
    distinctUntilChanged,
    filter,
    interval,
    map,
    merge,
    of,
    skip,
    takeUntil,
} from 'rxjs'

import { runSyncUnwrapped } from '@n0safe-labs/effect-core'

import type { SetupEvent } from '@deployer/setup-contracts'

import type { SetupPhase } from '@/modules/setup-health/setup-phase/setup-phase.service'
import type { OrchestrationStreamService } from '@/modules/setup-progress/services/orchestration-stream.service'

import { projectRunState } from './setup-run-state'

import type { SetupSnapshotService } from './setup-snapshot.service'
import type { SetupRunRepositoryShape } from '../repositories/setup-run.repository'

/** How many deltas a reconnecting client can replay. */
const EVENT_BUFFER = 1_000

/** How often a quiet stream proves it is alive. */
const HEARTBEAT_INTERVAL_MS = 3_000

export type SetupEventsShape = {
    /**
     * The event iterator: a snapshot FIRST, then deltas with a monotonic
     * sequence, then live events and heartbeats until the client disconnects.
     */
    readonly events: (afterSequence?: number) => Observable<SetupEvent>
}

/**
 * The replay buffer behind `session.events`.
 *
 * It wraps `OrchestrationStreamService` (the existing setup timeline) instead
 * of building a second one: the orchestration stream already carries the
 * cluster/install/handover step and log events, and the API's forwarded frames.
 * This service adds what the new contract needs — a `snapshot` first, the
 * canonical `state`/`terminal` events and a single monotonic sequence.
 */
class SetupEventsServiceImpl {
    private readonly logger = new Logger('SetupEventsService')

    private readonly subject = new ReplaySubject<SetupEvent>(EVENT_BUFFER)
    private readonly destroyed$ = new Subject<void>()
    private sequence = 0
    private started = false
    private lastState: string | null = null

    constructor(
        private readonly orchestration: OrchestrationStreamService['Service'],
        private readonly phase: SetupPhase['Service'],
        private readonly snapshots: SetupSnapshotService['Service'],
        private readonly runs: SetupRunRepositoryShape
    ) {}

    events(afterSequence = 0): Observable<SetupEvent> {
        this.start()
        const snapshotSequence = this.sequence
        const snapshot: SetupEvent = {
            type: 'snapshot',
            sequence: snapshotSequence,
            snapshot: this.snapshots.build(),
        }
        // The snapshot carries the CURRENT state. Replaying deltas older than
        // it would let a reconnecting client apply history on top of the
        // answer, walking finished steps back to pending. Only events after
        // BOTH the requested checkpoint and the snapshot are live.
        const checkpoint = Math.max(afterSequence, snapshotSequence)

        return merge(
            concat(
                of(snapshot),
                this.subject.pipe(
                    filter((event) => event.sequence > checkpoint)
                )
            ),
            interval(HEARTBEAT_INTERVAL_MS).pipe(map(() => this.heartbeat()))
        ).pipe(takeUntil(this.destroyed$))
    }

    /** Release subscriptions; called by the owning module/tests. */
    stop(): void {
        this.destroyed$.next()
        this.destroyed$.complete()
    }

    private start(): void {
        if (this.started) return
        this.started = true

        this.orchestration
            .liveAfter(0)
            .pipe(takeUntil(this.destroyed$))
            .subscribe({
                next: (event) => {
                    this.forward(event)
                },
                error: (error: unknown) => {
                    this.logger.warn(
                        `Orchestration stream failed: ${String(error)}`
                    )
                    this.publish({
                        type: 'terminal',
                        sequence: 0,
                        status: 'failed',
                        message: 'The setup event stream failed',
                    })
                },
            })

        // The live phase is the second producer: a transition that changes the
        // run's status/phase becomes a `state` delta. `skip(1)` drops the
        // BehaviorSubject's initial value — the snapshot already carries it.
        this.phase.snapshot$
            .pipe(
                skip(1),
                distinctUntilChanged(
                    (a, b) =>
                        a.phase === b.phase &&
                        a.failedPhase === b.failedPhase &&
                        a.detail === b.detail
                ),
                takeUntil(this.destroyed$)
            )
            .subscribe((snapshot) => {
                const projection = projectRunState(snapshot, null)
                const key = `${projection.status}:${projection.phase ?? 'none'}`
                if (this.lastState === key) return
                this.lastState = key
                this.publish({
                    type: 'state',
                    sequence: 0,
                    status: projection.status,
                    phase: projection.phase,
                    message: snapshot.detail,
                })
            })
    }

    private forward(event: EventFromStream): void {
        switch (event.type) {
            case 'snapshot': {
                for (const step of event.steps) {
                    this.publish({
                        type: 'step',
                        sequence: 0,
                        step: {
                            id: step.id,
                            title: step.title,
                            status: step.status,
                            logs: step.logs,
                            ...(step.description === undefined
                                ? {}
                                : { description: step.description }),
                            ...(step.durationMs === undefined
                                ? {}
                                : { durationMs: step.durationMs }),
                        },
                    })
                }
                this.recordSteps(event)
                return
            }
            case 'log':
                this.publish({
                    type: 'log',
                    sequence: 0,
                    stepId: event.stepId,
                    level: 'info',
                    message: event.line,
                })
                return
            case 'completed':
                this.publish({
                    type: 'terminal',
                    sequence: 0,
                    status: 'succeeded',
                    message: 'Setup completed',
                })
                return
            case 'error':
                this.publish({
                    type: 'terminal',
                    sequence: 0,
                    status: 'failed',
                    message: event.message,
                })
                return
            default:
                return
        }
    }

    /** Persist the journal's step rows so a restart can rebuild the timeline. */
    private recordSteps(
        event: Extract<EventFromStream, { type: 'snapshot' }>
    ): void {
        try {
            const run = runSyncUnwrapped(this.runs.latest())
            if (run === null) return
            for (const step of event.steps) {
                runSyncUnwrapped(
                    this.runs.upsertStep({
                        id: `${run.runId}:${step.id}`,
                        runId: run.runId,
                        stepId: step.id,
                        status: step.status,
                        logs: step.logs,
                        durationMs: step.durationMs ?? null,
                        error: step.error ?? null,
                        seq: event.seq,
                    })
                )
            }
        } catch (error: unknown) {
            this.logger.warn(`Could not record setup steps: ${String(error)}`)
        }
    }

    private publish(event: SetupEvent): void {
        this.sequence += 1
        this.subject.next({ ...event, sequence: this.sequence })
    }

    private heartbeat(): SetupEvent {
        return {
            type: 'heartbeat',
            // No state, no buffer: reusing the current sequence keeps it out of
            // the replay window while still satisfying the wire schema.
            sequence: this.sequence,
            at: new Date().toISOString(),
        }
    }
}

type EventFromStream = Parameters<
    OrchestrationStreamService['Service']['forward']
>[0]

/** The event iterator behind `session.events`. */
export class SetupEventsService extends Context.Service<
    SetupEventsService,
    SetupEventsShape
>()('orchestrator/SetupEventsService') {
    static readonly live = SetupEventsServiceImpl
}
