import { describe, expect, it } from 'vitest'

import { accessOf } from '@deployer/auth/authz/meta'
import { identityContract } from '@deployer/identity-contracts'
import { auditController, type AccessAudit } from '@deployer/nest-effect'

import { AnalyticsController } from './modules/analytics/controllers/analytics.controller'
import { ApiKeyController } from './modules/api-key/api-key.controller'
import { SecurityPolicyController } from './modules/api-key/security-policy.controller'
import { ApprovalController } from './modules/approval/controllers/approval.controller'
import { AuditController } from './modules/audit/controllers/audit.controller'
import { OrganizationInvitationController } from './modules/organization/controllers/organization-invitation.controller'
import { OrganizationMemberController } from './modules/organization/controllers/organization-member.controller'
import { OrganizationController } from './modules/organization/controllers/organization.controller'
import { PushController } from './modules/push/controllers/push.controller'
import { RoleController } from './modules/role/controllers/role.controller'
import { InvitationController } from './modules/role/invitations/controllers/invitation.controller'
import { StepUpController } from './modules/step-up/controllers/step-up.controller'
import { UserController } from './modules/user/controllers/user.controller'

/**
 * Every procedure this service exposes declares what it requires (`SEC-062`, `SEC-064`).
 *
 * The gate treats an undeclared procedure as a BUG in the procedure, not a decision about the caller — but in `shadow` it
 * only logs it, so a route added without a declaration still serves every signed-in caller and nobody notices. This walks
 * the contract the service actually mounts, so a new procedure fails the suite until someone says what it needs.
 *
 * Every procedure now declares in its controller (`accessRequired`, `accessSelf`, `accessPublic`, `accessDelegated`), so
 * the contract carries no decision. The audit calls each controller method and reads the middleware chain the host would
 * mount (`AUTHZ-012`, `SEC-064`).
 */
const userAudit = auditController(new UserController(), 'user')
const organizationAudit = auditController(
    new OrganizationController(),
    'organization'
)
const organizationMemberAudit = auditController(
    new OrganizationMemberController(),
    'organization.members'
)
const organizationInvitationAudit = auditController(
    new OrganizationInvitationController(),
    'organization.invitations'
)
const converted: AccessAudit[] = [
    userAudit,
    auditController(new ApiKeyController(), 'apiKey'),
    auditController(new SecurityPolicyController(), 'security'),
    auditController(new AuditController(), 'audit'),
    auditController(new ApprovalController(), 'approval'),
    auditController(new InvitationController(), 'invitation'),
    organizationAudit,
    organizationMemberAudit,
    organizationInvitationAudit,
    auditController(new RoleController(), 'role'),
    auditController(new AnalyticsController(), 'analytics'),
    auditController(new PushController(), 'push'),
    auditController(new StepUpController(), 'stepUp'),
]
const declaredInController = new Set(
    converted.flatMap((audit) => audit.declared)
)
const undeclaredInController = converted.flatMap((audit) => audit.undeclared)

/** A mounted route: a procedure contract, not a router. */
function isProcedure(
    node: unknown
): node is { '~orpc': { meta?: Record<PropertyKey, unknown> } } {
    if (node === null || typeof node !== 'object') return false
    const orpc = (node as { readonly '~orpc'?: Record<string, unknown> })[
        '~orpc'
    ]
    return orpc !== undefined && 'inputSchemas' in orpc
}

function procedures(node: unknown, path: string[] = []): string[] {
    if (isProcedure(node)) return [path.join('.')]
    if (node === null || typeof node !== 'object') return []
    return Object.entries(node).flatMap(([key, value]) =>
        procedures(value, [...path, key])
    )
}

/** Reads the declaration off the same object the gate sees. */
function declared(node: unknown, path: string[]): unknown {
    let current = node
    for (const key of path) current = (current as Record<string, unknown>)[key]
    return accessOf(current)
}

describe('identity authz declarations', () => {
    const paths = procedures(identityContract)

    it('finds the procedures it is meant to check', () => {
        // A guard that silently scans nothing is worse than no guard.
        expect(paths.length).toBeGreaterThan(30)
    })

    it('gates report reads on `analytics:read`, not just a session', () => {
        // Reports aggregate every project's deployments: a signed-in caller is not enough.
        const reportReads = [
            'analytics.getReport',
            'analytics.listReports',
            'analytics.downloadReport',
            'analytics.getReportContent',
            'analytics.listReportConfigs',
        ]

        expect(
            reportReads.filter((path) => !declaredInController.has(path))
        ).toEqual([])
    })

    it('declares access on every procedure', () => {
        const undeclared = paths
            .filter((path) => !declaredInController.has(path))
            .filter(
                (path) =>
                    declared(identityContract, path.split('.')) === undefined
            )

        expect(undeclared).toEqual([])
    })

    it('has every converted controller method declared', () => {
        const undeclared = undeclaredInController.filter(
            (path) => declared(identityContract, path.split('.')) === undefined
        )
        expect(undeclared).toEqual([])
    })

    it('has every user procedure declared in its controller, with the public surface named', () => {
        expect(userAudit.undeclared).toEqual([])
        expect(userAudit.declared.length).toBeGreaterThanOrEqual(14)
        expect(userAudit.publicSurface.map((entry) => entry.path)).toEqual([
            'user.checkEmail',
        ])
        // every converted path is a real contract procedure: a rename must not strand a declaration
        expect(
            userAudit.declared.filter((path) => !paths.includes(path))
        ).toEqual([])
    })

    it('declares the organization controllers as self-checked, with only invitation preview public', () => {
        for (const audit of [
            organizationAudit,
            organizationMemberAudit,
            organizationInvitationAudit,
        ]) {
            expect(audit.undeclared).toEqual([])
            expect(audit.deferred).toEqual([])
            expect(audit.ambiguous).toEqual([])
            expect(audit.delegated).toEqual([])
        }
        expect(organizationAudit.declared).toHaveLength(6)
        expect(organizationMemberAudit.declared).toHaveLength(5)
        expect(organizationInvitationAudit.declared).toHaveLength(6)
        expect(organizationAudit.publicSurface).toEqual([])
        expect(organizationMemberAudit.publicSurface).toEqual([])
        expect(organizationInvitationAudit.publicSurface).toEqual([
            {
                path: 'organization.invitations.preview',
                reason: 'organization invitation preview: the hashed, single-use, expiring token is the credential and the answer only greets the recipient',
            },
        ])
        expect(
            [
                ...organizationAudit.declared,
                ...organizationMemberAudit.declared,
                ...organizationInvitationAudit.declared,
            ].filter((path) => !paths.includes(path))
        ).toEqual([])
    })

    it('names a permission or `self` on the mutations, never a bare allow', () => {
        // A declaration that carries neither a permission, `self`, nor `public` would make the gate's own `decide` call
        // read an undefined permission — the one shape the type cannot rule out once it travels as metadata.
        const shapeless = paths
            .map(
                (path) =>
                    [path, declared(identityContract, path.split('.'))] as const
            )
            .filter(([, declaration]) => declaration !== undefined)
            .filter(([, declaration]) => {
                const value = declaration as {
                    permission?: unknown
                    self?: unknown
                    public?: unknown
                }
                return (
                    value.permission === undefined &&
                    value.self !== true &&
                    value.public !== true
                )
            })
            .map(([path]) => path)

        expect(shapeless).toEqual([])
    })
})
