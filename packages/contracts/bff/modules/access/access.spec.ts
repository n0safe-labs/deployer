import { describe, expect, it } from 'vitest'

import { savedViewAllowedFilterKeys, savedViewScreens } from '../saved-views'

import {
    accessApiKeySchema,
    accessAuditEntrySchema,
    accessAuditFiltersSchema,
    accessEffectiveExplainSchema,
    accessKeysCreateContract,
    accessKeysRotateContract,
    accessRolePatchSchema,
    accessSimulationSchema,
} from './access'

type ValidateFn = (
    input: unknown
) =>
    | Promise<{ issues?: unknown; value?: unknown }>
    | { issues?: unknown; value?: unknown }

interface StandardSchemaLike {
    '~standard': { validate: ValidateFn }
}

interface BuiltContract {
    '~orpc': { inputSchemas?: readonly unknown[] }
}

function contractInputSchema(contract: BuiltContract): StandardSchemaLike {
    const schema = contract['~orpc'].inputSchemas?.[0] as
        StandardSchemaLike | undefined
    if (schema === undefined) {
        throw new Error('the contract declares no input schema')
    }
    return schema
}

/**
 * A PATCH body must carry exactly what the caller sent.
 *
 * Zod applies a `.default()` to an absent field, so deriving the patch schema
 * from the create body with `.partial()` would inject `rank: 0`,
 * `scope: 'global'` and `description: null` into a label-only edit — silently
 * demoting a role or un-scoping it. This is the regression test for that.
 */
describe('accessRolePatchSchema', () => {
    it('parses a label-only edit without injecting defaults', () => {
        const parsed = accessRolePatchSchema.parse({ label: 'Ops' })
        expect(parsed).toEqual({ label: 'Ops' })
        expect('rank' in parsed).toBe(false)
        expect('scope' in parsed).toBe(false)
        expect('description' in parsed).toBe(false)
        expect('resourceId' in parsed).toBe(false)
    })

    it('keeps an explicit zero rank and null resource', () => {
        expect(
            accessRolePatchSchema.parse({ rank: 0, resourceId: null })
        ).toEqual({ rank: 0, resourceId: null })
    })

    it('strips a name instead of forwarding it', () => {
        expect(
            accessRolePatchSchema.parse({ name: 'renamed', label: 'Ops' })
        ).toEqual({ label: 'Ops' })
    })
})

describe('access audit contract', () => {
    it('accepts every auth-audit filter and rejects an inverted window', () => {
        const filters = {
            action: 'role-change',
            actorId: 'admin-1',
            targetId: 'user-1',
            group: 'changed',
            resource: 'roles',
            outcome: 'refused',
            from: '2026-11-01T00:00:00.000Z',
            to: '2026-11-30T23:59:59.000Z',
            correlationId: ' corr-1 ',
            requestId: 'req-1',
            traceparent:
                '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
        }
        expect(accessAuditFiltersSchema.parse(filters)).toMatchObject({
            group: 'changed',
            resource: 'roles',
            outcome: 'refused',
            correlationId: 'corr-1',
        })
        expect(
            accessAuditFiltersSchema.safeParse({
                from: '2026-11-30T00:00:00.000Z',
                to: '2026-11-01T00:00:00.000Z',
            }).success
        ).toBe(false)
    })

    it('carries nullable correlation fields on an audit entry', () => {
        const entry = accessAuditEntrySchema.parse({
            id: 1,
            action: 'sign-in',
            sentence: 'signed in',
            actor: { kind: 'none', id: null, label: 'Unknown' },
            targetId: null,
            result: 'success',
            ip: null,
            userAgent: null,
            detail: [],
            correlationId: 'corr-1',
            requestId: null,
            traceparent:
                '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
            createdAt: '2026-12-01T00:00:00.000Z',
        })
        expect(entry).toMatchObject({
            correlationId: 'corr-1',
            requestId: null,
        })
    })

    it('registers the auth-audit screen for saved views', () => {
        expect(savedViewScreens).toContain('accessAudit')
        expect(savedViewAllowedFilterKeys.accessAudit).toEqual([
            'action',
            'actorId',
            'targetId',
            'group',
            'resource',
            'outcome',
            'range',
            'from',
            'to',
        ])
    })
})

describe('access H06 additive contract fields', () => {
    const violation = {
        code: 'client_ip_unavailable' as const,
        permission: 'service:deploy',
        grantId: 'g-1',
        dependency: 'trusted_proxy_client_ip',
        detail: 'the client IP is unavailable',
    }

    it('carries the API key CIDR allowlist on the key row', () => {
        const key = accessApiKeySchema.parse({
            id: 'k-1',
            name: 'ci',
            prefix: 'dk_abc',
            role: 'viewer',
            roleLabel: 'Viewer',
            permissions: [],
            ipAllowlist: ['203.0.113.0/24'],
            scope: {
                type: 'platform',
                projectId: null,
                environmentId: null,
                projectName: null,
                environmentName: null,
            },
            rotatedFromId: null,
            rotatedToId: null,
            rotationEndsAt: null,
            state: 'active',
            expiresAt: null,
            createdAt: '2026-12-01T00:00:00.000Z',
            lastUsedAt: null,
            revokedAt: null,
        })
        expect(key.ipAllowlist).toEqual(['203.0.113.0/24'])
    })

    it('carries violations and client_ip_unavailable refusal on explain and simulate', () => {
        const explain = accessEffectiveExplainSchema.parse({
            subjectId: 'u-1',
            scope: 'project',
            scopeId: 'p-1',
            permission: 'service:deploy',
            allowed: false,
            builtIn: [],
            custom: [],
            permissions: [],
            denied: ['service:deploy'],
            sources: [],
            grants: [],
            decisions: [
                {
                    permission: 'service:deploy',
                    allowed: false,
                    reason: 'condition refused: client_ip_unavailable',
                    grantId: 'g-1',
                    expiresAt: null,
                    conditions: [],
                    conditionRefusal: 'client_ip_unavailable',
                },
            ],
            unattributed: [],
            violations: [violation],
        })
        expect(explain.violations).toEqual([violation])
        expect(explain.decisions[0]?.violations).toEqual([])
        expect(explain.decisions[0]?.conditionRefusal).toBe(
            'client_ip_unavailable'
        )

        const simulation = accessSimulationSchema.parse({
            subjectId: 'u-1',
            scope: 'project',
            scopeId: 'p-1',
            applied: false,
            before: [],
            after: [],
            added: [],
            removed: [],
            denied: [],
            decisions: [],
            unattributed: [],
        })
        expect(simulation.violations).toEqual([])
    })

    it('accepts and forwards ipAllowlist on key create and rotate inputs', async () => {
        const createSchema = contractInputSchema(accessKeysCreateContract)
        const created = await createSchema['~standard'].validate({
            body: {
                name: 'ci',
                role: 'viewer',
                expiresInDays: 30,
                scope: { type: 'platform' },
                ipAllowlist: ['203.0.113.0/24'],
            },
        })
        expect(created).not.toHaveProperty('issues')
        expect(created.value).toMatchObject({
            body: { ipAllowlist: ['203.0.113.0/24'] },
        })

        const rotateSchema = contractInputSchema(accessKeysRotateContract)
        const rotated = await rotateSchema['~standard'].validate({
            params: { id: 'k-1' },
            body: { overlapHours: 24, ipAllowlist: [] },
        })
        expect(rotated).not.toHaveProperty('issues')
        expect(rotated.value).toMatchObject({
            params: { id: 'k-1' },
            body: { overlapHours: 24, ipAllowlist: [] },
        })
    })
})
