import { Database } from 'bun:sqlite'
import { Effect } from 'effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { LocalDatabase } from '@deployer/node-state'

import { SetupRunRepository } from './setup-run.repository'

/**
 * The repository is a thin Drizzle wrapper, so the assertions are about the
 * three journal tables behaving as one unit: the run is the head, the steps and
 * operations hang off it, and a restart reads the same rows back.
 */
describe('SetupRunRepository', () => {
    let client: Database
    let repository: SetupRunRepository['Service']

    beforeEach(() => {
        client = new Database(':memory:')
        client.run(`
            CREATE TABLE setup_run (
                run_id text PRIMARY KEY NOT NULL,
                revision integer DEFAULT 0 NOT NULL,
                applied_revision integer,
                status text DEFAULT 'idle' NOT NULL,
                phase text,
                failed_phase text,
                operation_id text,
                attempt integer DEFAULT 0 NOT NULL,
                configuration_json text,
                configuration_hash text,
                terminal_type text,
                terminal_revision integer,
                terminal_message text,
                gate_opened_at text,
                created_at text NOT NULL,
                updated_at text NOT NULL
            )
        `)
        client.run(`
            CREATE TABLE setup_run_step (
                id text PRIMARY KEY NOT NULL,
                run_id text NOT NULL,
                step_id text NOT NULL,
                status text DEFAULT 'pending' NOT NULL,
                logs text,
                duration_ms integer,
                error text,
                seq integer DEFAULT 0 NOT NULL
            )
        `)
        client.run(`
            CREATE TABLE setup_run_operation (
                operation_id text PRIMARY KEY NOT NULL,
                run_id text NOT NULL,
                revision integer NOT NULL,
                attempt integer DEFAULT 0 NOT NULL,
                state text DEFAULT 'started' NOT NULL,
                error text,
                created_at text NOT NULL,
                updated_at text NOT NULL
            )
        `)
        repository = new SetupRunRepository.live(new LocalDatabase.live(client))
    })

    afterEach(() => {
        client.close()
    })

    const run = <A>(effect: Effect.Effect<A, unknown>): Promise<A> =>
        Effect.runPromise(effect)

    it('returns null before any run exists', async () => {
        await expect(run(repository.latest())).resolves.toBeNull()
    })

    it('creates a run, reads it back and updates it', async () => {
        await run(
            repository.create({
                runId: 'run-1',
                revision: 1,
                status: 'draft',
                configurationJson: { strategy: 'local' },
                configurationHash: 'hash-1',
                createdAt: '2026-12-03T10:00:00.000Z',
                updatedAt: '2026-12-03T10:00:00.000Z',
            })
        )

        const created = await run(repository.latest())
        expect(created).toMatchObject({
            runId: 'run-1',
            revision: 1,
            status: 'draft',
            configurationJson: { strategy: 'local' },
        })

        await run(
            repository.update('run-1', {
                status: 'applying',
                phase: 'installing',
                operationId: 'op-1',
                attempt: 1,
            })
        )

        const updated = await run(repository.find('run-1'))
        expect(updated).toMatchObject({
            status: 'applying',
            phase: 'installing',
            operationId: 'op-1',
            attempt: 1,
        })
        expect((updated?.updatedAt ?? '') > '2026-12-03T10:00:00.000Z').toBe(
            true
        )
    })

    it('records and updates one operation per apply', async () => {
        await run(
            repository.create({
                runId: 'run-1',
                revision: 1,
                status: 'ready',
                createdAt: '2026-12-03T10:00:00.000Z',
                updatedAt: '2026-12-03T10:00:00.000Z',
            })
        )
        await run(
            repository.createOperation({
                operationId: 'op-1',
                runId: 'run-1',
                revision: 1,
                attempt: 1,
                state: 'started',
                createdAt: '2026-12-03T10:00:00.000Z',
                updatedAt: '2026-12-03T10:00:00.000Z',
            })
        )

        expect(await run(repository.findOperation('op-1'))).toMatchObject({
            operationId: 'op-1',
            state: 'started',
        })

        await run(
            repository.updateOperation('op-1', {
                state: 'succeeded',
            })
        )
        expect(await run(repository.findOperation('op-1'))).toMatchObject({
            state: 'succeeded',
        })
    })

    it('upserts step rows in sequence order', async () => {
        await run(
            repository.create({
                runId: 'run-1',
                revision: 1,
                status: 'applying',
                createdAt: '2026-12-03T10:00:00.000Z',
                updatedAt: '2026-12-03T10:00:00.000Z',
            })
        )
        await run(
            repository.upsertStep({
                id: 'run-1:start_api',
                runId: 'run-1',
                stepId: 'start_api',
                status: 'in_progress',
                logs: ['starting'],
                durationMs: null,
                error: null,
                seq: 2,
            })
        )
        await run(
            repository.upsertStep({
                id: 'run-1:initialize_swarm',
                runId: 'run-1',
                stepId: 'initialize_swarm',
                status: 'completed',
                logs: [],
                durationMs: 12,
                error: null,
                seq: 1,
            })
        )
        // A repeated snapshot updates in place, never duplicates.
        await run(
            repository.upsertStep({
                id: 'run-1:start_api',
                runId: 'run-1',
                stepId: 'start_api',
                status: 'completed',
                logs: ['starting', 'ready'],
                durationMs: 42,
                error: null,
                seq: 3,
            })
        )

        const steps = await run(repository.listSteps('run-1'))
        expect(steps.map((step) => [step.stepId, step.status])).toEqual([
            ['initialize_swarm', 'completed'],
            ['start_api', 'completed'],
        ])
        expect(steps[1]?.logs).toEqual(['starting', 'ready'])
        expect(steps[1]?.durationMs).toBe(42)
    })
})
