import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import { Inject, Injectable, type OnApplicationBootstrap } from '@nestjs/common'

import {
    decideBoot,
    fetchStatus,
    gateFor,
    type GateDecision,
    type OrchestratorStatus,
    type PersistedSetupState,
    type Phase,
    type RuntimeMode,
} from '@deployer/orchestrator'

export const ORCHESTRATOR_STATE_FILE = 'ORCHESTRATOR_STATE_FILE'
export const ORCHESTRATOR_MODE = 'ORCHESTRATOR_MODE'

interface PersistedState {
    phase: Phase
    setupState: PersistedSetupState
    detail: string | null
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
 * The boot authority.
 *
 * It decides `setup` vs `tier` from persisted state, owns the phase, and answers
 * the gate every other app asks before it serves. In `compose` mode it does not
 * create containers — compose does — but it still owns this decision, so the
 * order is the same in both modes.
 */
@Injectable()
export class OrchestratorService implements OnApplicationBootstrap {
    private state: PersistedState = {
        phase: 'inactive',
        setupState: 'not_started',
        detail: null,
    }

    constructor(
        @Inject(ORCHESTRATOR_STATE_FILE) private readonly stateFile: string,
        @Inject(ORCHESTRATOR_MODE) private readonly mode: RuntimeMode
    ) {
        this.state = this.load()
    }

    onApplicationBootstrap(): void {
        this.boot()
    }

    /** Read persisted state (the node's setup state) and decide what this boot means. */
    boot(): OrchestratorStatus {
        const decision = decideBoot(this.state.setupState)
        this.transition(decision.phase, `boot: ${decision.action}`)
        return this.status()
    }

    status(): OrchestratorStatus {
        return {
            mode: this.mode,
            phase: this.state.phase,
            setupState: this.state.setupState,
        }
    }

    gate(service: string): GateDecision {
        return gateFor(this.state.phase, service)
    }

    /** The wizard reports operator progress; only forward transitions are accepted. */
    advance(to: Phase, detail?: string): OrchestratorStatus {
        const allowed = NEXT[this.state.phase] ?? []
        if (!allowed.includes(to) && to !== 'failed') {
            return this.status()
        }
        this.transition(to, detail ?? null)
        return this.status()
    }

    /** The setup flow completed: the tier may start (BFF is released last by the gate). */
    handover(setupState: PersistedSetupState = 'setup_done'): OrchestratorStatus {
        this.state.setupState = setupState
        this.transition('launching', 'handover')
        return this.status()
    }

    private transition(phase: Phase, detail: string | null): void {
        this.state = { ...this.state, phase, detail: detail ?? this.state.detail }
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
            // A corrupt state file is "unconfigured", never a crash loop.
        }
        return { phase: 'inactive', setupState: 'not_started', detail: null }
    }

    private persist(): void {
        try {
            mkdirSync(dirname(this.stateFile), { recursive: true })
            writeFileSync(this.stateFile, JSON.stringify(this.state), {
                mode: 0o600,
            })
        } catch {
            // State persistence is best-effort; the phase still lives in memory.
        }
    }
}

/** The orchestrator's own gate client, for a future self-check or CLI. */
export { fetchStatus }
