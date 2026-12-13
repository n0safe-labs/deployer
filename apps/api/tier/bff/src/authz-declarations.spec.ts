import { readdirSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { auditModules, type AuditedModule } from '@deployer/shared/server'

/**
 * Every procedure the BFF serves declares what it requires (`AUTHZ-012`, `SEC-064`).
 *
 * Discovery walks every `*.controller.ts` under `src` instead of a hardcoded map, so a
 * controller added to the edge cannot be mounted without passing through this audit. The
 * audit is the boot's own `auditModules`: it calls only the methods carrying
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
    .flatMap((module: Record<string, unknown>) => Object.values(module))
    .filter(
        (value): value is new () => object =>
            typeof value === 'function' && value.name.endsWith('Controller')
    )
    // Three BFF controllers inject a collaborator but bind no `@Implement` method, so
    // `auditModules` never calls them; the audit only needs an instance to read methods.
    .map((Ctor) => ({ instance: new Ctor(), metatype: Ctor }))

const mounted: AuditedModule = {
    controllers: { values: () => instances },
}

const { audit, unauditable } = auditModules([mounted])
const procedures = audit.declared.length + audit.undeclared.length

describe('bff authz declarations', () => {
    it('walked every controller the edge mounts', () => {
        expect(instances.length).toBeGreaterThanOrEqual(35)
        expect(procedures).toBeGreaterThanOrEqual(650)
    })

    it('declares access on every procedure it serves', () => {
        expect(audit.undeclared).toEqual([])
    })

    it('never declares two access middlewares on one procedure', () => {
        expect(audit.ambiguous).toEqual([])
    })

    it('can audit every implemented procedure', () => {
        expect(unauditable, 'an @Implement method could not be read').toEqual(
            []
        )
    })

    it('delegates the screens whose decision belongs to a service, with a reason', () => {
        expect(audit.delegated.length).toBeGreaterThan(0)
        for (const entry of audit.delegated) {
            expect(entry.reason.trim()).not.toBe('')
        }
    })

    it('keeps every public route reviewed, each with a reason', () => {
        for (const entry of audit.publicSurface) {
            expect(entry.reason.trim()).not.toBe('')
        }
    })
})
