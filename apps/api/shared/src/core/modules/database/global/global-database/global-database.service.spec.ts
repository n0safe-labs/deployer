import { Effect } from 'effect'
import { describe, it, expect } from 'vitest'

import {
    GlobalDatabaseService,
    type GlobalDatabase,
} from './global-database.service'

describe('GlobalDatabaseService', () => {
    it('is not initialized until a connection is given, and refuses to hand out a database before', () => {
        const service = new GlobalDatabaseService.live()

        expect(service.isInitialized).toBe(false)
        expect(() => service.db).toThrowError(/has not been initialized yet/)

        const db = {} as never
        service.init(db)
        expect(service.isInitialized).toBe(true)
        expect(service.db).toBe(db)
    })

    it('probes an Effect-style connection through the Effect-aware handle', async () => {
        const service = new GlobalDatabaseService.live({
            execute: () => Effect.fail(new Error('database down')),
        } as unknown as GlobalDatabase)

        expect(await Effect.runPromise(service.probe())).toBe(false)
    })
})
