import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import { Context, Effect } from 'effect'

import type {
    PersistedSetupState,
    Phase,
    RuntimeMode,
} from '@deployer/orchestrator'
import {
    decideBoot,
    gateFor,
    type GateDecision,
    type OrchestratorStatus,
} from '@deployer/orchestrator'

interface PersistedState {
    phase: Phase
    setupState: PersistedSetupState
    detail: string | null
}

export type OrchestratorShape = {
    readonly boot: () => Effect.Effect<OrchestratorStatus>
    readonly status: () => Effect.Effect<OrchestratorStatus>
    readonly gate: (service: string) => Effect.Effect<GateDecision>
    readonly advance: (
        phase: Phase,
        detail?: string
    ) => Effect.Effect<OrchestratorStatus>
    readonly handover: (
        setupState?: PersistedSetupState
    ) => Effect.Effect<OrchestratorStatus>
    /** Re-read the durable setup state and take the boot decision if it changed. */
    readonly reconcile: () => Effect.Effect<OrchestratorStatus>
}

const NEXT: Partial<Record<Phase, readonly Phase[]>> = {
    inactive: ['collecting', 'failed'],
    collecting: ['clustering', 'failed'],
    clustering: ['launching', 'failed'],
    launching: ['ready', 'failed'],
    ready: ['running', 'failed'],
    running: ['recovering', 'failed'],
    recovering: ['running', 'failed'],
    failed: ['collecting', 'launching', 'recovering'],
}

/**
 * The boot authority, as an Effect service like every other domain service.
 *
 * The phase is the orchestrator's own state and lives in a file. The SETUP STATE
 * is not: `node_config` in the node's local SQLite is the durable record the
 * wizard writes, so it is read through `readSetupState` on every decision. The
 * file is a cache of the phase, never the authority on whether the node is
 * configured — losing it must not reopen the wizard on a live platform.
 */
export class OrchestratorService extends Context.Service<
    OrchestratorService,
    OrchestratorShape
>()('orchestrator/Service') {
    static readonly live = class implements OrchestratorShape {
        private state: PersistedState

        constructor(
            private readonly stateFile: string,
            private readonly mode: RuntimeMode,
            /**
             * Reads `node_config.setupState` synchronously. `null` means "no
             * answer" (no row yet, or the local database failed); the last known
             * value is kept rather than guessing.
             */
            private readonly readSetupState?: () => PersistedSetupState | null
        ) {
            this.state = this.load()
        }

        boot(): Effect.Effect<OrchestratorStatus> {
            return Effect.sync(() => {
                this.refreshSetupState()
                const decision = decideBoot(this.state.setupState, this.mode)
                this.transition(decision.phase, `boot: ${decision.action}`)
                return this.snapshot()
            })
        }

        status(): Effect.Effect<OrchestratorStatus> {
            return Effect.sync(() => {
                this.refreshSetupState()
                return this.snapshot()
            })
        }

        gate(service: string): Effect.Effect<GateDecision> {
            return Effect.sync(() => {
                this.refreshSetupState()
                return gateFor(this.state.phase, service)
            })
        }

        advance(
            phase: Phase,
            detail?: string
        ): Effect.Effect<OrchestratorStatus> {
            return Effect.sync(() => {
                const allowed = NEXT[this.state.phase] ?? []
                if (!allowed.includes(phase) && phase !== 'failed') {
                    return this.snapshot()
                }
                this.transition(phase, detail ?? null)
                return this.snapshot()
            })
        }

        handover(
            setupState: PersistedSetupState = 'setup_done'
        ): Effect.Effect<OrchestratorStatus> {
            return Effect.sync(() => {
                this.state.setupState = setupState
                // The phase a handover lands in is the boot decision, not a
                // constant: compose already started the infrastructure, so it
                // releases the services immediately; swarm has to launch it.
                const decision = decideBoot(setupState, this.mode)
                this.transition(decision.phase, `handover: ${decision.action}`)
                return this.snapshot()
            })
        }

        reconcile(): Effect.Effect<OrchestratorStatus> {
            return Effect.sync(() => {
                this.refreshSetupState()
                const awaitingTier =
                    this.state.phase === 'inactive' ||
                    (this.state.phase === 'collecting' &&
                        this.state.setupState === 'setup_done')
                if (awaitingTier) {
                    const decision = decideBoot(
                        this.state.setupState,
                        this.mode
                    )
                    this.transition(
                        decision.phase,
                        `reconcile: ${decision.action}`
                    )
                }
                return this.snapshot()
            })
        }

        /** Adopt the durable setup state when it changed; never regress the phase here. */
        private refreshSetupState(): void {
            const observed = this.readSetupState?.()
            if (observed === undefined || observed === null) return
            if (observed === this.state.setupState) return
            this.state = { ...this.state, setupState: observed }
            this.persist()
        }

        private snapshot(): OrchestratorStatus {
            return {
                mode: this.mode,
                phase: this.state.phase,
                setupState: this.state.setupState,
                detail: this.state.detail ?? undefined,
            }
        }

        private transition(phase: Phase, detail: string | null): void {
            this.state = {
                ...this.state,
                phase,
                detail: detail ?? this.state.detail,
            }
            this.persist()
        }

        private load(): PersistedState {
            try {
                if (existsSync(this.stateFile)) {
                    const parsed = JSON.parse(
                        readFileSync(this.stateFile, 'utf8')
                    ) as Partial<PersistedState>
                    return {
                        phase: parsed.phase ?? 'inactive',
                        setupState: parsed.setupState ?? 'not_started',
                        detail: parsed.detail ?? null,
                    }
                }
            } catch {
                // A corrupt state file means "unconfigured", never a crash loop.
            }
            return {
                phase: 'inactive',
                setupState: 'not_started',
                detail: null,
            }
        }

        private persist(): void {
            try {
                mkdirSync(dirname(this.stateFile), { recursive: true })
                writeFileSync(this.stateFile, JSON.stringify(this.state), {
                    mode: 0o600,
                })
            } catch {
                // Persistence is best-effort; the phase still lives in memory.
            }
        }
    }
}
