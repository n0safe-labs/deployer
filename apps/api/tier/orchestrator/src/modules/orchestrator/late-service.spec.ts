import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { lateService, ServiceNotReady } from './late-service'

const run = Effect.runSync

describe('lateService', () => {
    it('fails with a clear reason until the real service is installed', () => {
        const late = run(
            lateService<{ ping: () => string }>(
                'database',
                'the global database is not running yet'
            )
        )

        expect(run(late.isInstalled())).toBe(false)
        const failure = run(Effect.flip(late.get()))
        expect(failure).toBeInstanceOf(ServiceNotReady)
        expect(failure.service).toBe('database')
        expect(failure.reason).toContain('not running yet')
    })

    it('answers with the installed implementation afterwards', () => {
        const late = run(
            lateService<{ ping: () => string }>('database', 'later')
        )
        run(late.install({ ping: () => 'pong' }))

        expect(run(late.isInstalled())).toBe(true)
        expect(run(late.get()).ping()).toBe('pong')
    })

    it('replaces the implementation when installed twice', () => {
        const late = run(lateService<string>('auth', 'later'))
        run(late.install('first'))
        run(late.install('second'))

        expect(run(late.get())).toBe('second')
    })
})
