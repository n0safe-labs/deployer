import { describe, expect, it } from 'vitest'

import { auditModules } from '@deployer/shared/server'

import { OrchestratorController } from './modules/orchestrator/orchestrator.controller'
import { OrchestratorPlatformInternalController } from './modules/platform-host/controllers/orchestrator-platform-internal.controller'
import { SetupSessionController } from './modules/setup-engine/controllers/setup-session.controller'
import { WizardController } from './modules/setup-wizard/wizard.controller'
import { UpgradeController } from './modules/upgrade/upgrade.controller'

/**
 * Every procedure the orchestrator mounts declares its access (`AUTHZ-012`,
 * `SEC-064`).
 *
 * The four user/setup-facing controllers are anonymous today (pre-account setup,
 * internal tier control, CLI upgrade), so every procedure is an explicit
 * `accessPublic` exception with a reason. The platform-internal controller stays
 * `accessDelegated` behind the signed system-actor claim. The audit walks the
 * `@Implement` methods only (`auditModules`), so private helpers on the wizard are
 * not called and a newly added route without a declaration fails here before boot.
 */

const auditOf = (instance: object, metatype: unknown) =>
    auditModules([
        {
            controllers: {
                values: () => [{ instance, metatype }],
            },
        },
    ]).audit

const orchestrator = auditOf(
    new OrchestratorController(),
    OrchestratorController
)
const setupSession = auditOf(
    new SetupSessionController(),
    SetupSessionController
)
// WizardController's injected services are never touched when the audit calls
// each @Implement method to read the middleware chain it returns.
const wizard = auditOf(
    new WizardController(
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never
    ),
    WizardController
)
const upgrade = auditOf(new UpgradeController(), UpgradeController)
const platformInternal = auditOf(
    new OrchestratorPlatformInternalController(),
    OrchestratorPlatformInternalController
)

const audits = [orchestrator, setupSession, wizard, upgrade]
const publicSurface = audits.flatMap((audit) => audit.publicSurface)

describe('orchestrator authz declarations', () => {
    it('declares access on every procedure it mounts', () => {
        for (const audit of [...audits, platformInternal]) {
            expect(audit.undeclared).toEqual([])
            expect(audit.ambiguous).toEqual([])
            expect(audit.deferred).toEqual([])
        }
    })

    it('keeps the declared surface counts stable', () => {
        expect(orchestrator.declared).toHaveLength(13)
        expect(setupSession.declared).toHaveLength(15)
        expect(wizard.declared).toHaveLength(14)
        expect(upgrade.declared).toHaveLength(5)
        expect(platformInternal.declared).toHaveLength(71)
        expect(publicSurface).toHaveLength(47)
    })

    it('explicitly declares all 47 procedures public with honest reasons', () => {
        for (const audit of audits) {
            expect(audit.publicSurface).toHaveLength(audit.declared.length)
        }
        for (const entry of publicSurface) {
            expect(entry.reason.trim(), entry.path).not.toBe('')
            expect(entry.reason, entry.path).toMatch(
                /no account|pre-account|internal|not verified/i
            )
        }
        for (const entry of publicSurface.filter((entry) =>
            entry.path.startsWith('WizardController.')
        )) {
            if (
                entry.path === 'WizardController.getPreflight' ||
                entry.path === 'WizardController.triggerInitialize'
            ) {
                expect(entry.reason, entry.path).toMatch(/x-setup-claim/)
            } else {
                expect(entry.reason, entry.path).not.toMatch(/x-setup-claim/)
            }
        }
    })

    it('keeps the delegated platform-internal surface non-public', () => {
        expect(platformInternal.publicSurface).toEqual([])
        expect(platformInternal.delegated).toHaveLength(71)
        for (const entry of platformInternal.delegated) {
            expect(entry.reason.trim(), entry.path).not.toBe('')
        }
    })
})
