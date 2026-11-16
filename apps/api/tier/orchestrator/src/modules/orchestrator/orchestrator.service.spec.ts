import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { OrchestratorService } from './orchestrator.service'

const run = Effect.runSync

function make(setupState?: 'setup_done'): {
    orchestrator: InstanceType<typeof OrchestratorService.live>
    file: string
} {
    const dir = mkdtempSync(join(tmpdir(), 'orchestrator-'))
    const file = join(dir, 'state.json')
    if (setupState === 'setup_done') {
        run(new OrchestratorService.live(file, 'swarm').handover('setup_done'))
    }
    return { orchestrator: new OrchestratorService.live(file, 'swarm'), file }
}

describe('OrchestratorService', () => {
    it('releases setup on an unconfigured node and keeps the BFF closed', () => {
        const { orchestrator } = make()
        expect(run(orchestrator.boot()).phase).toBe('collecting')
        expect(run(orchestrator.gate('setup')).allowed).toBe(true)
        expect(run(orchestrator.gate('bff')).allowed).toBe(false)
    })

    it('releases the tier on a configured node without the wizard', () => {
        const { orchestrator } = make('setup_done')
        expect(run(orchestrator.boot()).phase).toBe('launching')
        expect(run(orchestrator.gate('postgres')).allowed).toBe(true)
        expect(run(orchestrator.gate('bff')).allowed).toBe(false)
    })

    it('releases the BFF only in running, and withdraws setup there', () => {
        const { orchestrator } = make('setup_done')
        run(orchestrator.boot())
        run(orchestrator.advance('ready', 'services up'))
        expect(run(orchestrator.gate('health')).allowed).toBe(true)
        expect(run(orchestrator.gate('bff')).allowed).toBe(false)

        run(orchestrator.advance('running', 'bff up'))
        expect(run(orchestrator.gate('bff')).allowed).toBe(true)
        expect(run(orchestrator.gate('setup')).allowed).toBe(false)
    })

    it('refuses a backward transition instead of regressing the phase', () => {
        const { orchestrator } = make('setup_done')
        run(orchestrator.boot())
        run(orchestrator.advance('ready'))
        run(orchestrator.advance('collecting'))
        expect(run(orchestrator.status()).phase).toBe('ready')
    })

    it('persists state across a restart', () => {
        const { orchestrator, file } = make('setup_done')
        run(orchestrator.boot())
        run(orchestrator.advance('ready'))
        expect(run(new OrchestratorService.live(file, 'swarm').status()).phase).toBe(
            'ready'
        )
    })

    it('boots in compose mode with the same decision', () => {
        const dir = mkdtempSync(join(tmpdir(), 'orchestrator-'))
        const orchestrator = new OrchestratorService.live(
            join(dir, 'state.json'),
            'compose'
        )
        expect(run(orchestrator.boot())).toMatchObject({
            mode: 'compose',
            phase: 'collecting',
        })
        expect(run(orchestrator.gate('setup')).allowed).toBe(true)
    })
})
