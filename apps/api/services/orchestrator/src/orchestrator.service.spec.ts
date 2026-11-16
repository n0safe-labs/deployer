import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { OrchestratorService } from './orchestrator.service'

function make(setupState?: 'setup_done'): {
    orchestrator: OrchestratorService
    file: string
} {
    const dir = mkdtempSync(join(tmpdir(), 'orchestrator-'))
    const file = join(dir, 'state.json')
    if (setupState === 'setup_done') {
        new OrchestratorService(file, 'swarm').handover('setup_done')
    }
    return { orchestrator: new OrchestratorService(file, 'swarm'), file }
}

describe('OrchestratorService', () => {
    it('releases setup on an unconfigured node and keeps the BFF closed', () => {
        const { orchestrator } = make()
        expect(orchestrator.boot().phase).toBe('collecting')
        expect(orchestrator.gate('setup').allowed).toBe(true)
        expect(orchestrator.gate('bff').allowed).toBe(false)
    })

    it('releases the tier on a configured node without the wizard', () => {
        const { orchestrator } = make('setup_done')
        expect(orchestrator.boot().phase).toBe('launching')
        expect(orchestrator.gate('postgres').allowed).toBe(true)
        expect(orchestrator.gate('bff').allowed).toBe(false)
    })

    it('releases the BFF only in running, and withdraws setup there', () => {
        const { orchestrator } = make('setup_done')
        orchestrator.boot()
        orchestrator.advance('ready', 'services up')
        expect(orchestrator.gate('health').allowed).toBe(true)
        expect(orchestrator.gate('bff').allowed).toBe(false)

        orchestrator.advance('running', 'bff up')
        expect(orchestrator.gate('bff').allowed).toBe(true)
        expect(orchestrator.gate('setup').allowed).toBe(false)
    })

    it('refuses a backward transition instead of regressing the phase', () => {
        const { orchestrator } = make('setup_done')
        orchestrator.boot()
        orchestrator.advance('ready')
        orchestrator.advance('collecting')
        expect(orchestrator.status().phase).toBe('ready')
    })

    it('persists state across a restart', () => {
        const { orchestrator, file } = make('setup_done')
        orchestrator.boot()
        orchestrator.advance('ready')
        expect(new OrchestratorService(file, 'swarm').status().phase).toBe(
            'ready'
        )
    })

    it('boots in compose mode with the same decision', () => {
        const dir = mkdtempSync(join(tmpdir(), 'orchestrator-'))
        const orchestrator = new OrchestratorService(
            join(dir, 'state.json'),
            'compose'
        )
        expect(orchestrator.boot()).toMatchObject({
            mode: 'compose',
            phase: 'collecting',
        })
        expect(orchestrator.gate('setup').allowed).toBe(true)
    })
})
