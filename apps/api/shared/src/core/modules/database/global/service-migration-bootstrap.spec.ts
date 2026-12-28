import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { listServiceMigrations } from '@deployer/schema'

import { ServiceMigrationsMissingError } from '../migrations/service-migrations'

import {
    ServiceMigrationBootstrap,
    type ServiceMigrationBootstrapDeps,
} from './service-migration-bootstrap'

import type { GlobalDatabase } from './global-database/global-database.service'

/** `health` has a committed folder; the expected count is read from it, never hardcoded. */
const expected = listServiceMigrations('health').length

// Every case below injects `apply`/`applied`: there is no handle to build without a database, so this one cast is the fake.
const database = { db: {} as GlobalDatabase }

function bootstrap(deps: Partial<ServiceMigrationBootstrapDeps> = {}) {
    const appliedServices: string[] = []
    const counted: number[] = []
    const instance = new ServiceMigrationBootstrap.live({
        service: 'health',
        database,
        migrateOnBoot: false,
        applied: () => {
            counted.push(1)
            return Effect.succeed(expected)
        },
        apply: (input) => {
            appliedServices.push(input.service)
            return Effect.succeed('applied')
        },
        ...deps,
    })
    return { instance, appliedServices, counted }
}

describe('ServiceMigrationBootstrap', () => {
    it('skips a platform-global process with no DB_SERVICE', async () => {
        const { instance, appliedServices, counted } = bootstrap({
            service: undefined,
        })

        await expect(
            Effect.runPromise(instance.onModuleInit())
        ).resolves.toBeUndefined()

        expect(appliedServices).toEqual([])
        expect(counted).toEqual([])
    })

    it('fails closed when the orchestrator has not applied the folder yet', async () => {
        const { instance, appliedServices } = bootstrap({
            applied: () => Effect.succeed(expected - 1),
        })

        const failure: unknown = await Effect.runPromise(
            instance.onModuleInit()
        ).catch((error: unknown) => error)

        expect(failure).toBeInstanceOf(Error)
        const message = failure instanceof Error ? failure.message : ''
        expect(message).toMatch(/\d+ of \d+ applied/)
        expect(message).toMatch(/orchestrator owns service migrations/)
        expect(message).toMatch(
            `${String(expected - 1)} of ${String(expected)} applied`
        )
        expect(appliedServices).toEqual([])
    })

    it('boots when the journal already matches its own folder', async () => {
        const { instance, appliedServices } = bootstrap({
            applied: () => Effect.succeed(expected),
        })

        await expect(
            Effect.runPromise(instance.onModuleInit())
        ).resolves.toBeUndefined()
        expect(appliedServices).toEqual([])
    })

    it('applies at boot only when SERVICE_DB_MIGRATE_ON_BOOT opts in', async () => {
        const { instance, appliedServices, counted } = bootstrap({
            migrateOnBoot: true,
        })

        await expect(
            Effect.runPromise(instance.onModuleInit())
        ).resolves.toBeUndefined()
        expect(appliedServices).toEqual(['health'])
        expect(counted).toEqual([])
    })

    it('treats an already-current schema as success on the opt-in path', async () => {
        const calls: string[] = []
        const { instance } = bootstrap({
            migrateOnBoot: true,
            apply: (input) => {
                calls.push(input.service)
                return Effect.succeed('already-applied')
            },
        })

        await expect(
            Effect.runPromise(instance.onModuleInit())
        ).resolves.toBeUndefined()
        expect(calls).toEqual(['health'])
    })

    it('never boots a service with no committed migration', async () => {
        const { instance, appliedServices, counted } = bootstrap({
            service: 'billing',
        })

        await expect(
            Effect.runPromise(instance.onModuleInit())
        ).rejects.toBeInstanceOf(ServiceMigrationsMissingError)
        expect(appliedServices).toEqual([])
        expect(counted).toEqual([])
    })

    it('fails the boot when the applied count cannot be read, preserving the error', async () => {
        const original = new Error('journal unreadable')
        const { instance } = bootstrap({
            applied: () => Effect.fail(original),
        })

        const failure: unknown = await Effect.runPromise(
            instance.onModuleInit()
        ).catch((error: unknown) => error)

        expect(failure).toBe(original)
        expect(failure).toBeInstanceOf(Error)
        expect((failure as Error).message).toMatch(/journal unreadable/)
    })

    it('fails the boot when the opt-in apply fails, preserving the error', async () => {
        const original = new Error('syntax error')
        const { instance } = bootstrap({
            migrateOnBoot: true,
            apply: () => Effect.fail(original),
        })

        const failure: unknown = await Effect.runPromise(
            instance.onModuleInit()
        ).catch((error: unknown) => error)

        expect(failure).toBe(original)
        expect(failure).toBeInstanceOf(Error)
        expect((failure as Error).message).toMatch(/syntax error/)
    })
})
