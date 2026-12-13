import { readdirSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { auditModules, type AuditedModule } from '@deployer/shared/server'

/**
 * Every procedure the runtime service mounts declares what it requires (`AUTHZ-012`,
 * `SEC-064`).
 *
 * Discovery walks every `*.controller.ts` under `src` instead of a hardcoded map, so a
 * controller added to the service cannot be mounted without passing through this audit.
 * The audit is the boot's own `auditModules`: it calls only the methods carrying
 * `@Implement(...)` and reports one it cannot call as unauditable.
 */
const controllerFiles = (
    readdirSync(import.meta.dirname, { recursive: true }) as string[]
).filter((file) => file.endsWith('.controller.ts'))

// `import.meta.glob` is Vite-only; Bun's test runtime does not transform it.
const instances = (
    await Promise.all(
        controllerFiles.map(
            (file) => import(path.join(import.meta.dirname, file))
        )
    )
)
    .flatMap((module) => Object.values(module))
    .filter(
        (value): value is new () => object =>
            typeof value === 'function' && value.name.endsWith('Controller')
    )
    .map((Ctor) => ({ instance: new Ctor(), metatype: Ctor }))

const mounted: AuditedModule = {
    controllers: { values: () => instances },
}

const { audit, unauditable } = auditModules([mounted])
const procedures = audit.declared.length + audit.undeclared.length

describe('runtime authz declarations', () => {
    it('walked every controller the service mounts', () => {
        expect(instances.length).toBeGreaterThanOrEqual(25)
        expect(procedures).toBeGreaterThanOrEqual(250)
    })

    it('declares access on every procedure it mounts', () => {
        expect(audit.undeclared).toEqual([])
    })

    it('never declares two access middlewares on one procedure', () => {
        expect(audit.ambiguous).toEqual([])
    })

    it('can audit every implemented procedure', () => {
        expect(
            unauditable,
            'an @Implement method could not be read'
        ).toEqual([])
    })

    it('keeps the public surface to the reviewed routes, each with a reason', () => {
        expect(audit.publicSurface.map((entry) => entry.path).sort()).toEqual([
            'DeploymentController.deployHook',
            'PreviewGatewayController.state',
            'PreviewGatewayController.wake',
        ])
        for (const entry of audit.publicSurface) {
            expect(entry.reason.trim()).not.toBe('')
        }
    })
})
