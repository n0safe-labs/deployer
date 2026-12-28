import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

/** Source-only wiring checks for the standalone delivery worker entrypoint. */
describe('delivery worker main wiring', () => {
    const source = readFileSync(new URL('./main.ts', import.meta.url), 'utf8')
    const roleDefault = "process.env.DEPLOYER_PROCESS_ROLE ??= 'worker'"
    const scopeDefault = "process.env.DEPLOYER_WORKER_SCOPE ??= 'delivery'"
    const workerModuleImport = "await import('./app.module')"

    it('sets worker role and scope defaults before importing the local module', () => {
        expect(source).toContain(roleDefault)
        expect(source).toContain(scopeDefault)
        const index = source.indexOf(workerModuleImport)
        expect(index).toBeGreaterThan(-1)
        expect(source.indexOf(roleDefault)).toBeLessThan(index)
        expect(source.indexOf(scopeDefault)).toBeLessThan(index)
    })

    it('imports the local worker module only dynamically and no tier app root', () => {
        expect(source).not.toMatch(/from\s+['"]\.\/app\.module['"]/)
        expect(source).not.toContain('@deployer/svc-')
        expect(source).not.toContain('@deployer/bff')
    })

    it('uses the delivery worker port and app name', () => {
        expect(source).toContain("workerServicePort('delivery')")
        expect(source).toContain("'svc-delivery-worker'")
    })

    it('never joins the service mesh and boots database dependencies', () => {
        expect(source).not.toContain('joinServiceMeshOnNode')
        expect(source).not.toContain('joinRuntimeMesh')
        expect(source).toContain('bootstrapWorkerService')
        expect(source).toContain('DEPENDENCIES.database')
    })

    it('supports the one-shot runner mode', () => {
        expect(source).toContain("process.argv.includes('--once')")
        expect(source).toContain('runWorkerOnce')
    })

    it('waits on the identity gate resource when an orchestrator URL is set', () => {
        expect(source).toContain("service: 'identity'")
    })
})
