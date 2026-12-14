import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

/**
 * Source-only: the fleet app must NOT provide the service-health probe runner any
 * more. Importing the module here would boot heavy dependencies, so the proof reads
 * the root module file. The probe runner (and its sweep lease) lives in svc-health.
 */
describe('FleetServiceModule wiring', () => {
    const source = readFileSync(
        new URL('./app.module.ts', import.meta.url),
        'utf8'
    )

    it('does not import the service-health probe module', () => {
        expect(source).not.toContain('ServiceHealthProbeModule')
    })

    it('does not reference the moved module directory', () => {
        expect(source).not.toContain('modules/service-health')
    })
})
