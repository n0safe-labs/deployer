import {
    mkdtempSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Logger } from '@nestjs/common'
import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { PersistedSetupState } from '@deployer/orchestrator'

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

    it('releases the BFF with the services at ready, and withdraws setup there', () => {
        const { orchestrator } = make('setup_done')
        run(orchestrator.boot())
        run(orchestrator.advance('ready', 'services up'))
        expect(run(orchestrator.gate('health')).allowed).toBe(true)
        // The BFF runs the schema migrations every service waits for, so it is
        // released with the services, not after them (packages/orchestrator/gate.ts).
        expect(run(orchestrator.gate('bff')).allowed).toBe(true)
        expect(run(orchestrator.gate('setup')).allowed).toBe(false)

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
        expect(
            run(new OrchestratorService.live(file, 'swarm').status()).phase
        ).toBe('ready')
    })

    it('boots in compose mode ready: compose already started the infra', () => {
        const dir = mkdtempSync(join(tmpdir(), 'orchestrator-'))
        const file = join(dir, 'state.json')
        run(
            new OrchestratorService.live(file, 'compose').handover('setup_done')
        )
        const orchestrator = new OrchestratorService.live(file, 'compose')
        expect(run(orchestrator.boot())).toMatchObject({
            mode: 'compose',
            phase: 'ready',
        })
        expect(run(orchestrator.gate('health')).allowed).toBe(true)
        expect(run(orchestrator.gate('bff')).allowed).toBe(true)
    })

    it('keeps a configured swarm node in launching', () => {
        const { orchestrator } = make('setup_done')
        expect(run(orchestrator.boot()).phase).toBe('launching')
    })

    it('boots an unconfigured node in setup in both modes', () => {
        const dir = mkdtempSync(join(tmpdir(), 'orchestrator-'))
        const file = join(dir, 'state.json')
        const compose = new OrchestratorService.live(file, 'compose')
        expect(run(compose.boot()).phase).toBe('collecting')
        expect(run(compose.gate('setup')).allowed).toBe(true)
    })

    it('takes the tier decision from node_config, not from the phase file', () => {
        const dir = mkdtempSync(join(tmpdir(), 'orchestrator-'))
        let setupState: PersistedSetupState = 'not_started'
        const orchestrator = new OrchestratorService.live(
            join(dir, 'state.json'),
            'compose',
            () => setupState
        )

        expect(run(orchestrator.boot()).phase).toBe('collecting')

        // The wizard finishes while this process is already up.
        setupState = 'setup_done'
        expect(run(orchestrator.reconcile()).phase).toBe('ready')
        expect(run(orchestrator.gate('health')).allowed).toBe(true)
        expect(run(orchestrator.gate('bff')).allowed).toBe(true)
    })

    it('never reopens the wizard when the phase file is lost', () => {
        const dir = mkdtempSync(join(tmpdir(), 'orchestrator-'))
        const orchestrator = new OrchestratorService.live(
            join(dir, 'missing.json'),
            'compose',
            () => 'setup_done'
        )

        expect(run(orchestrator.boot()).phase).toBe('ready')
        expect(run(orchestrator.gate('setup'))).toMatchObject({
            allowed: false,
            code: 'already-configured',
        })
    })

    it('keeps the last known state when node_config cannot be read', () => {
        const dir = mkdtempSync(join(tmpdir(), 'orchestrator-'))
        const orchestrator = new OrchestratorService.live(
            join(dir, 'state.json'),
            'swarm',
            () => null
        )

        expect(run(orchestrator.boot()).phase).toBe('collecting')
        expect(run(orchestrator.reconcile()).phase).toBe('collecting')
    })

    it('warns with a sanitized cause when the state file is corrupt and still boots unconfigured', () => {
        const dir = mkdtempSync(join(tmpdir(), 'orchestrator-'))
        const file = join(dir, 'state.json')
        writeFileSync(
            file,
            'postgres://u:supersecret@host/db password=hunter2'
        )
        const warn = vi
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined)
        try {
            const orchestrator = new OrchestratorService.live(file, 'swarm')
            expect(warn).toHaveBeenCalledTimes(1)
            const message = String(warn.mock.calls[0]?.[0])
            expect(message).toContain('load failed:')
            expect(message).not.toContain('supersecret')
            expect(message).not.toContain('hunter2')
            expect(run(orchestrator.boot()).phase).toBe('collecting')
        } finally {
            warn.mockRestore()
        }
    })

    it('dedupes repeated identical persist failures and logs again after a success', () => {
        const dir = mkdtempSync(join(tmpdir(), 'orchestrator-'))
        const blocker = join(dir, 'blocker')
        const file = join(blocker, 'state.json')
        writeFileSync(blocker, 'not a directory')
        const warn = vi
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined)
        try {
            const orchestrator = new OrchestratorService.live(file, 'swarm')
            run(orchestrator.boot())
            run(orchestrator.boot())
            run(orchestrator.boot())
            expect(warn).toHaveBeenCalledTimes(1)
            expect(String(warn.mock.calls[0]?.[0])).toContain(
                'persist failed:'
            )

            rmSync(blocker)
            run(orchestrator.boot())
            rmSync(blocker, { recursive: true, force: true })
            writeFileSync(blocker, 'not a directory')
            run(orchestrator.boot())
            expect(warn).toHaveBeenCalledTimes(2)
        } finally {
            warn.mockRestore()
        }
    })
})
