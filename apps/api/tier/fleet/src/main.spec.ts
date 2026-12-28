import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

/**
 * Source-only: the fleet API entrypoint must fail fast when worker env is
 * requested. The standalone worker app (`@deployer/worker-reconciliation`) owns
 * worker tasks.
 */
describe('fleet API entrypoint', () => {
    const source = readFileSync(new URL('./main.ts', import.meta.url), 'utf8')

    it('fails fast when worker env is requested', () => {
        expect(source).toContain("DEPLOYER_PROCESS_ROLE === 'worker'")
        expect(source).toContain('DEPLOYER_WORKER_SCOPE')
        expect(source).toContain('@deployer/worker-reconciliation')
    })

    it('does not reference workerServicePort', () => {
        expect(source).not.toContain('workerServicePort')
    })
})
