import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { ServiceMigrationBootstrap } from './service-migration-bootstrap'

const database = { db: {} } as never
const pool = {} as never

function bootstrap(
    deps: Partial<ConstructorParameters<typeof ServiceMigrationBootstrap.live>[0]>
) {
    const calls: { service: string }[] = []
    const instance = new ServiceMigrationBootstrap.live({
        mode: 'shared',
        service: undefined,
        database,
        pool,
        apply: (input) => {
            calls.push({ service: input.service })
            return Promise.resolve('applied')
        },
        ...deps,
    })
    return { instance, calls }
}

describe('ServiceMigrationBootstrap', () => {
    it('does nothing in shared mode: no existing deployment changes behaviour', async () => {
        const { instance, calls } = bootstrap({ mode: 'shared', service: 'health' })

        await Effect.runPromise(instance.onModuleInit())

        expect(calls).toEqual([])
    })

    it("applies the service's own migrations in split mode", async () => {
        const { instance, calls } = bootstrap({ mode: 'split', service: 'health' })

        await Effect.runPromise(instance.onModuleInit())

        expect(calls).toEqual([{ service: 'health' }])
    })

    it('fails the boot when the migration fails', async () => {
        const { instance } = bootstrap({
            mode: 'split',
            service: 'health',
            apply: () => Promise.reject(new Error('syntax error')),
        })

        await expect(Effect.runPromise(instance.onModuleInit())).rejects.toThrow(
            /syntax error/
        )
    })

    it('fails the boot when split mode does not say which service it is', async () => {
        const { instance, calls } = bootstrap({ mode: 'split', service: undefined })

        await expect(Effect.runPromise(instance.onModuleInit())).rejects.toThrow(
            /DB_SERVICE/
        )
        expect(calls).toEqual([])
    })

    it('treats an already-current schema as success', async () => {
        const { instance } = bootstrap({
            mode: 'split',
            service: 'health',
            apply: () => Promise.resolve('already-applied'),
        })

        await expect(
            Effect.runPromise(instance.onModuleInit())
        ).resolves.toBeUndefined()
    })
})
