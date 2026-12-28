import { describe, expect, it } from 'vitest'

import { auditModules, type AuditedModule } from '@deployer/shared/server'

/**
 * Every procedure the agent service mounts declares what it requires (`AUTHZ-012`,
 * `SEC-064`).
 *
 * Discovery walks every `*.controller.ts` under `src` so a controller added to
 * the service cannot be mounted without passing through this audit. The audit is
 * the boot's own `auditModules`: it calls only methods carrying `@Implement(...)`
 * and reports one it cannot call as unauditable.
 */
const instances = Object.values(
    import.meta.glob<Record<string, unknown>>('./**/*.controller.ts', {
        eager: true,
    })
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

describe('agent authz declarations', () => {
    it('walked every controller the service mounts', () => {
        expect(instances.length).toBeGreaterThanOrEqual(2)
        expect(procedures).toBeGreaterThanOrEqual(6)
    })

    it('declares access on every procedure it mounts', () => {
        expect(audit.undeclared).toEqual([])
    })

    it('never declares two access middlewares on one procedure', () => {
        expect(audit.ambiguous).toEqual([])
    })

    it('keeps every delegated declaration with a reason', () => {
        for (const entry of audit.delegated) {
            expect(entry.reason.trim()).not.toBe('')
        }
    })

    it('keeps every public route reviewed, each with a reason', () => {
        for (const entry of audit.publicSurface) {
            expect(entry.reason.trim()).not.toBe('')
        }
    })

    it('can audit every implemented procedure', () => {
        expect(unauditable, 'an @Implement method could not be read').toEqual(
            []
        )
    })
})
