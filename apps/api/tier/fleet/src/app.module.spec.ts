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

    it('does not provide the worker runtime; the standalone worker app owns it', () => {
        expect(source).not.toContain('workerRuntimeProviders')
        expect(source).not.toContain('FLEET_WORKER_JOBS')
    })

    it('does not branch on worker mode; the API process is always svc-fleet', () => {
        expect(source).not.toContain('isWorkerProcess')
        expect(source).toContain("service: 'svc-fleet'")
    })

    it('wires remote auth and role catalogue exactly once, not the local DB-backed modules', () => {
        expect(source).toContain(
            "from '@deployer/shared/core/authz/role-catalogue-remote.module'"
        )
        expect(source).toContain(
            "from '@deployer/shared/core/modules/auth/remote-auth.module'"
        )
        expect(source).toContain(
            "from '@deployer/shared/core/modules/node-state/projection-node-secrets.module'"
        )
        expect(source).not.toContain(
            "from '@deployer/shared/core/authz/role-catalogue.module'"
        )
        expect(source).not.toContain(
            "from '@deployer/shared/core/modules/auth/auth.module'"
        )
        for (const name of [
            'ProjectionNodeSecretsModule',
            'RoleCatalogueRemoteModule',
            'RemoteAuthModule',
        ]) {
            expect(
                source.match(new RegExp(`\\b${name},`, 'g')) ?? [],
                name
            ).toHaveLength(1)
        }
    })
})
