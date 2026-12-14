import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { NodeConfigRow } from '@deployer/node-state'
import type {
    SetupRunOperationRow,
    SetupRunRow,
    SetupRunStepRow,
} from '@deployer/schema/local'
import type { SetupSnapshot } from '@deployer/setup-contracts'

import { SetupPhase } from '@/modules/setup-health/setup-phase/setup-phase.service'
import { testEnvService } from '@/test-support/env'

import { SetupRunConflict, SetupRunValidation } from '../setup-engine.errors'

import { SetupRunService } from './setup-run.service'

import type { SetupSnapshotService } from './setup-snapshot.service'
import type {
    SetupRunOperationPatch,
    SetupRunPatch,
    SetupRunRepositoryShape,
} from '../repositories/setup-run.repository'

const nodeRow = {
    id: 1,
    nodeId: 'node-1',
    strategy: 'local',
    setupState: 'not_started',
    databaseUrl: null,
    databaseProvisioning: null,
    configuredAt: null,
    meshUrlsSnapshot: [],
} as unknown as NodeConfigRow

const snapshot = {
    runId: 'run-1',
    revision: 1,
    status: 'draft',
} as unknown as SetupSnapshot

/** An in-memory repository: the SQL is covered by its own spec. */
function makeRepository(initial: SetupRunRow | null = null) {
    let run = initial
    const operations = new Map<string, SetupRunOperationRow>()
    const steps: SetupRunStepRow[] = []
    const repository = {
        latest: () => Effect.succeed<SetupRunRow | null>(run),
        find: () => Effect.succeed<SetupRunRow | null>(run),
        create: (row: SetupRunRow) => {
            run = { ...row }
            return Effect.succeed(run)
        },
        update: (runId: string, patch: SetupRunPatch) => {
            if (run !== null && run.runId === runId) {
                run = { ...run, ...patch }
            }
            return Effect.succeed<SetupRunRow | null>(run)
        },
        findOperation: (operationId: string) =>
            Effect.succeed<SetupRunOperationRow | null>(
                operations.get(operationId) ?? null
            ),
        createOperation: (row: SetupRunOperationRow) => {
            operations.set(row.operationId, { ...row })
            return Effect.succeed(row)
        },
        updateOperation: (
            operationId: string,
            patch: SetupRunOperationPatch
        ) => {
            const current = operations.get(operationId)
            if (current === undefined) {
                return Effect.succeed<SetupRunOperationRow | null>(null)
            }
            const next = { ...current, ...patch }
            operations.set(operationId, next)
            return Effect.succeed<SetupRunOperationRow | null>(next)
        },
        listSteps: () =>
            Effect.succeed(steps.filter((step) => step.runId === run?.runId)),
        upsertStep: (row: SetupRunStepRow) => {
            const index = steps.findIndex((step) => step.id === row.id)
            if (index === -1) steps.push(row)
            else steps[index] = { ...steps[index], ...row }
            return Effect.succeed(row)
        },
    } as unknown as SetupRunRepositoryShape
    return { repository, steps, operations, current: () => run }
}

function makeService() {
    const phases = new SetupPhase.live()
    const { repository } = makeRepository(null)
    const open = vi.fn(() => {
        phases.record('launching', 'compose owns the API')
        return Promise.resolve()
    })
    const attempt = vi.fn()
    const gate = { open } as unknown as ConstructorParameters<
        typeof SetupRunService.live
    >[2]
    const handover = { attempt } as unknown as ConstructorParameters<
        typeof SetupRunService.live
    >[3]
    const nodeConfig = {
        find: () => Effect.succeed(nodeRow),
    } as unknown as ConstructorParameters<typeof SetupRunService.live>[4]
    const snapshots = {
        build: () => snapshot,
    } as unknown as SetupSnapshotService['Service']
    const env = testEnvService({ SETUP_MODE: 'dev' })

    const service = new SetupRunService.live(
        repository,
        phases,
        gate,
        handover,
        nodeConfig,
        snapshots,
        env
    )
    return { service, phases, open, attempt, repository }
}

const run = <A>(effect: Effect.Effect<A, unknown>): Promise<A> =>
    Effect.runPromise(effect)

const localDraft = {
    revision: 1,
    commandId: 'command-1',
    patch: {
        strategy: 'local',
        serverUrl: 'http://setup.test',
        admin: { name: 'Ada', email: 'ada@example.com' },
        managedWeb: 'api-only',
        password: 'a-strong-password',
        existingDatabaseUrl: 'postgresql://u:p@db:5432/deployer',
    },
    secrets: [],
}

describe('SetupRunService', () => {
    it('rejects a stale revision and accepts current + 1', async () => {
        const { service } = makeService()

        await run(service.update(localDraft))
        const error = await run(
            service.update({ ...localDraft, revision: 1, commandId: 'c-2' })
        ).catch((failure: unknown) => failure)

        expect(error).toBeInstanceOf(SetupRunConflict)
        expect((error as SetupRunConflict).code).toBe('SETUP_REVISION_CONFLICT')

        const accepted = await run(
            service.update({
                ...localDraft,
                revision: 2,
                commandId: 'c-3',
            })
        )
        expect(accepted).toBe(snapshot)
    })

    it('treats a replayed commandId as a no-op', async () => {
        const { service, repository } = makeService()

        await run(service.update(localDraft))
        await run(service.update(localDraft))

        expect(repository.latest).toBeDefined()
        expect((await run(repository.latest()))?.revision).toBe(1)
    })

    it('applies once and returns the existing run for a duplicate operationId', async () => {
        const { service, open } = makeService()

        await run(service.update(localDraft))
        await run(service.apply({ revision: 1, operationId: 'operation-1' }))
        await run(service.apply({ revision: 1, operationId: 'operation-1' }))

        expect(open).toHaveBeenCalledTimes(1)
        expect(open).toHaveBeenCalledWith(
            expect.objectContaining({
                strategy: 'local',
                password: 'a-strong-password',
                existingDatabaseUrl: 'postgresql://u:p@db:5432/deployer',
            })
        )
    })

    it('persists no plaintext secret in the draft', async () => {
        const { service } = makeService()

        await run(service.update(localDraft))
        const draft = service.draft()

        expect(JSON.stringify(draft.configuration)).not.toContain(
            'a-strong-password'
        )
        expect(draft.secrets).toContain('admin.password')
        expect(draft.secrets).toContain('database.url')
    })

    it('refuses cancel after the gate has opened', async () => {
        const { service } = makeService()
        await run(service.update(localDraft))
        await run(service.apply({ revision: 1, operationId: 'operation-1' }))

        const error = await run(
            service.cancel({ operationId: 'operation-1' })
        ).catch((failure: unknown) => failure)

        expect(error).toBeInstanceOf(SetupRunConflict)
        expect((error as SetupRunConflict).code).toBe('SETUP_NOT_CANCELLABLE')
    })

    it('retries a post-gate failure through the handover, not the gate', async () => {
        const { service, phases, open, attempt } = makeService()
        await run(service.update(localDraft))
        await run(service.apply({ revision: 1, operationId: 'operation-1' }))

        phases.record('provisioning', 'the install job is running')
        phases.fail('the install job failed')
        service.snapshot() // reconcile the journal to failed/installing

        await run(service.retry({ operationId: 'operation-2' }))

        expect(attempt).toHaveBeenCalledTimes(1)
        // The gate opened exactly once, on the original apply.
        expect(open).toHaveBeenCalledTimes(1)
    })

    it('refuses apply when the choices are invalid', async () => {
        const { service } = makeService()
        await run(
            service.update({
                revision: 1,
                commandId: 'command-1',
                patch: { strategy: 'local' },
                secrets: [],
            })
        )

        const error = await run(
            service.apply({ revision: 1, operationId: 'operation-1' })
        ).catch((failure: unknown) => failure)

        expect(error).toBeInstanceOf(SetupRunValidation)
        expect((error as SetupRunValidation).code).toBe(
            'SETUP_VALIDATION_FAILED'
        )
    })
})
