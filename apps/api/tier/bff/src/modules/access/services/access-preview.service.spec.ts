import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import { accessSimulateContract } from '@deployer/bff-contracts'

import { ServiceClients } from '@/clients/service-clients'
import {
    IdentityReadsPort,
    ProjectReadsPort,
} from '@/clients/service-clients.clients.port'

import { AccessRolesService } from './access-roles/access-roles.service'

import type {
    IdentityEffectiveDecision,
    IdentityRoleSimulation,
} from '../access.mapper'

const template = {
    id: null,
    slug: 'administrator',
    name: 'administrator',
    label: 'Administrator',
    description: 'Runs the platform.',
    scope: 'global' as const,
    baseRole: null,
    rank: 9,
    permissions: ['role:read', 'user:list'],
    system: true,
    source: 'system' as const,
}

const diff = {
    templateSlug: 'administrator',
    roleId: 'r-1',
    current: ['role:read'],
    proposed: ['role:read', 'user:list'],
    added: ['user:list'],
    removed: [],
    retained: ['role:read'],
    refused: [{ permission: 'user:delete', reason: 'you do not hold it' }],
}

const grant = {
    id: 'g-1',
    source: 'role' as const,
    role: 'release-manager',
    permissions: ['service:deploy'],
    scope: 'project' as const,
    scopeId: 'p-1',
    effect: 'allow' as const,
    expiresAt: new Date('2027-01-01T00:00:00Z'),
    notBefore: null,
    condition: { kind: 'time' as const, summary: 'until 2027' },
    inherited: false,
}

const decision: IdentityEffectiveDecision = {
    permission: 'service:deploy',
    allowed: true,
    reason: 'granted by release-manager',
    grantId: 'g-1',
    expiresAt: new Date('2027-01-01T00:00:00Z'),
    conditions: ['time: until 2027'],
    conditionRefusal: 'condition-not-met',
    violations: [
        {
            code: 'condition_not_met' as const,
            permission: 'service:deploy',
            grantId: 'g-1',
            dependency: null,
            detail: 'the condition did not hold',
        },
    ],
}

const explainAnswer = {
    subjectId: 'u-1',
    scope: 'project' as const,
    scopeId: 'p-1',
    permission: 'service:deploy',
    allowed: true,
    builtIn: ['role:read'],
    custom: ['service:deploy'],
    permissions: ['role:read', 'service:deploy'],
    denied: [],
    sources: ['support@project'],
    grants: [grant],
    decisions: [decision],
    unattributed: [
        {
            source: 'group' as const,
            detail: 'inherited from the owners group',
            permissions: ['service:deploy'],
        },
        {
            source: 'undeclared' as const,
            detail: 'no controller declares legacy:act',
            permissions: ['legacy:act'],
        },
    ],
    violations: decision.violations,
}

const simulation: IdentityRoleSimulation = {
    subjectId: 'u-1',
    scope: 'project' as const,
    scopeId: 'p-1',
    applied: false as const,
    before: ['role:read'],
    after: ['role:read', 'service:deploy'],
    added: ['service:deploy'],
    removed: [],
    denied: [],
    decisions: [decision],
    violations: decision.violations,
}

const logRow = {
    id: 1,
    at: new Date('2026-12-12T10:00:00Z'),
    actorId: 'u-1',
    actorRole: 'admin',
    actorKind: 'user',
    permission: 'service:deploy',
    resource: 'service',
    action: 'deploy',
    scopeKind: 'project',
    scopeId: 'p-1',
    decision: 'allow' as const,
    mode: 'enforce' as const,
    enforced: true,
    wouldStatus: 200,
    reason: 'granted by release-manager',
    undeclared: false,
    correlationId: 'c-1',
}

function makeService(explainResult: unknown = explainAnswer) {
    const templates = vi.fn(() => Effect.succeed({ templates: [template] }))
    const templateDiff = vi.fn(() => Effect.succeed(diff))
    const explain = vi.fn(() => Effect.succeed(explainResult))
    const simulate = vi.fn(() => Effect.succeed(simulation))
    const decisions = vi.fn(() =>
        Effect.succeed({ items: [logRow], bounded: 5000 })
    )
    const create = vi.fn()
    const update = vi.fn()
    const assign = vi.fn()
    const service = provideTo(new AccessRolesService.live(), (effect) =>
        effect
            .pipe(
                Effect.provideService(IdentityReadsPort, {
                    effect: {
                        role: {
                            templates,
                            templateDiff,
                            explain,
                            simulate,
                            decisions,
                            create,
                            update,
                            assign,
                        },
                    },
                } as unknown as IdentityReadsPort['Service'])
            )
            .pipe(
                Effect.provideService(ProjectReadsPort, {} as never),
                Effect.provideService(ServiceClients, {} as never)
            )
    )
    return {
        service,
        templates,
        templateDiff,
        explain,
        simulate,
        decisions,
        create,
        update,
        assign,
    }
}

describe('AccessRolesService preview reads', () => {
    it('asks for every template, or one scope, and maps the catalogue', async () => {
        const { service, templates } = makeService()

        const all = await Effect.runPromise(service.templates())
        await Effect.runPromise(service.templates('project'))

        expect(templates).toHaveBeenNthCalledWith(1, { query: {} })
        expect(templates).toHaveBeenNthCalledWith(2, {
            query: { scope: 'project' },
        })
        expect(all.templates).toEqual([template])
    })

    it('forwards the template slug and the role it is measured against', async () => {
        const { service, templateDiff } = makeService()

        const measured = await Effect.runPromise(
            service.templateDiff('administrator', 'r-1')
        )

        expect(templateDiff).toHaveBeenCalledWith({
            params: { slug: 'administrator' },
            query: { roleId: 'r-1' },
        })
        expect(measured.refused).toEqual(diff.refused)
    })

    it('forwards an explain query exactly and normalises its dates', async () => {
        const { service, explain } = makeService()

        const answer = await Effect.runPromise(
            service.effectiveExplain({
                subjectId: 'u-1',
                scope: 'project',
                scopeId: 'p-1',
                permission: 'service:deploy',
            })
        )

        expect(explain).toHaveBeenCalledWith({
            query: {
                subjectId: 'u-1',
                scope: 'project',
                scopeId: 'p-1',
                permission: 'service:deploy',
            },
        })
        expect(answer.grants[0]?.expiresAt).toBe('2027-01-01T00:00:00.000Z')
        expect(answer.decisions[0]?.conditions).toEqual(decision.conditions)
        expect(answer.decisions[0]?.conditionRefusal).toBe('condition-not-met')
        expect(answer.decisions[0]?.violations).toEqual(decision.violations)
        expect(answer.violations).toEqual(decision.violations)
        expect(answer.unattributed).toEqual(explainAnswer.unattributed)
    })

    it('forwards explicit request facts on explain, and omits them when absent', async () => {
        const { service, explain } = makeService()

        await Effect.runPromise(
            service.effectiveExplain({
                subjectId: 'u-1',
                scope: 'project',
                scopeId: 'p-1',
                requestIp: '10.0.0.4',
                requestEnvironmentKind: 'production',
            })
        )
        expect(explain).toHaveBeenCalledWith({
            params: undefined,
            query: {
                subjectId: 'u-1',
                scope: 'project',
                scopeId: 'p-1',
                requestIp: '10.0.0.4',
                requestEnvironmentKind: 'production',
            },
            body: undefined,
            headers: undefined,
        })
    })

    it('answers an empty unattributed list when identity omits the field', async () => {
        const { unattributed: _omitted, ...withoutUnattributed } = explainAnswer
        const { service } = makeService(withoutUnattributed)

        const answer = await Effect.runPromise(
            service.effectiveExplain({
                subjectId: 'u-1',
                scope: 'project',
                scopeId: 'p-1',
            })
        )

        expect(answer.unattributed).toEqual([])
        expect(answer.violations).toEqual(decision.violations)
        expect(answer.decisions[0]?.violations).toEqual(decision.violations)
    })

    it('answers empty violations when identity predates the field', async () => {
        const { violations: _explainViolations, ...explainWithoutViolations } =
            explainAnswer
        const {
            violations: _decisionViolations,
            ...decisionWithoutViolations
        } = decision
        const { service } = makeService({
            ...explainWithoutViolations,
            decisions: [
                {
                    ...decisionWithoutViolations,
                    conditionRefusal: 'client_ip_unavailable',
                },
            ],
        })

        const answer = await Effect.runPromise(
            service.effectiveExplain({
                subjectId: 'u-1',
                scope: 'project',
                scopeId: 'p-1',
            })
        )

        expect(answer.violations).toEqual([])
        expect(answer.decisions[0]?.violations).toEqual([])
        expect(answer.decisions[0]?.conditionRefusal).toBe(
            'client_ip_unavailable'
        )
    })

    it('posts the simulation whole, returns applied:false and writes nothing', async () => {
        const { service, simulate, create, update, assign } = makeService()
        const input = {
            subjectId: 'u-1',
            scope: 'project' as const,
            scopeId: 'p-1',
            change: {
                kind: 'grant' as const,
                roleId: 'r-1',
                permissions: ['service:deploy'],
                effect: 'allow' as const,
                expiresAt: null,
                condition: null,
            },
        }

        const answer = await Effect.runPromise(service.simulate(input))

        expect(simulate).toHaveBeenCalledWith(input)
        expect(answer.applied).toBe(false)
        expect(answer.added).toEqual(['service:deploy'])
        // A preview is a read: no role write reaches identity.
        expect(create).not.toHaveBeenCalled()
        expect(update).not.toHaveBeenCalled()
        expect(assign).not.toHaveBeenCalled()
    })

    it('forwards request facts on simulate and maps unattributed access', async () => {
        const { service, simulate } = makeService()
        simulate.mockReturnValueOnce(
            Effect.succeed({
                ...simulation,
                decisions: [
                    {
                        ...decision,
                        allowed: false,
                        conditionRefusal: 'missing-request-fact' as const,
                    },
                ],
                unattributed: [
                    {
                        source: 'group' as const,
                        detail: 'group "Owners" is outside the requested scope',
                        permissions: [],
                    },
                ],
            })
        )
        const input = {
            subjectId: 'u-1',
            scope: 'project' as const,
            scopeId: 'p-1',
            requestIp: '10.0.0.4',
            requestEnvironmentKind: 'staging',
            change: {
                kind: 'grant' as const,
                roleId: 'r-1',
                permissions: ['service:deploy'],
                effect: 'allow' as const,
                expiresAt: null,
                condition: null,
            },
        }

        const answer = await Effect.runPromise(service.simulate(input))

        expect(simulate).toHaveBeenCalledWith({
            subjectId: 'u-1',
            scope: 'project',
            scopeId: 'p-1',
            requestIp: '10.0.0.4',
            requestEnvironmentKind: 'staging',
            change: input.change,
        })
        expect(answer.applied).toBe(false)
        expect(answer.decisions[0]?.conditionRefusal).toBe(
            'missing-request-fact'
        )
        expect(answer.decisions[0]?.violations).toEqual(decision.violations)
        expect(answer.violations).toEqual(decision.violations)
        expect(answer.unattributed).toEqual([
            {
                source: 'group',
                detail: 'group "Owners" is outside the requested scope',
                permissions: [],
            },
        ])
    })

    it('carries client_ip_unavailable refusals and violations on simulation', async () => {
        const { service, simulate } = makeService()
        simulate.mockReturnValueOnce(
            Effect.succeed({
                ...simulation,
                decisions: [
                    {
                        ...decision,
                        allowed: false,
                        conditionRefusal: 'client_ip_unavailable' as const,
                        violations: [
                            {
                                code: 'client_ip_unavailable' as const,
                                permission: 'service:deploy',
                                grantId: 'g-1',
                                dependency: 'trusted_proxy_client_ip',
                                detail: 'the client IP is unavailable',
                            },
                        ],
                    },
                ],
                violations: [
                    {
                        code: 'client_ip_unavailable' as const,
                        permission: 'service:deploy',
                        grantId: 'g-1',
                        dependency: 'trusted_proxy_client_ip',
                        detail: 'the client IP is unavailable',
                    },
                ],
            })
        )

        const answer = await Effect.runPromise(
            service.simulate({
                subjectId: 'u-1',
                scope: 'project',
                scopeId: 'p-1',
                change: {
                    kind: 'grant',
                    roleId: 'r-1',
                    permissions: ['service:deploy'],
                    effect: 'allow',
                    expiresAt: null,
                    condition: null,
                },
            })
        )

        expect(answer.decisions[0]?.conditionRefusal).toBe(
            'client_ip_unavailable'
        )
        expect(answer.decisions[0]?.violations[0]?.code).toBe(
            'client_ip_unavailable'
        )
        expect(answer.violations[0]?.dependency).toBe('trusted_proxy_client_ip')
    })

    it('binds the preview to a POST route', () => {
        const meta = (
            accessSimulateContract as unknown as {
                '~orpc': {
                    meta: { '~openapi': { method: string; path: string } }
                }
            }
        )['~orpc'].meta['~openapi']

        expect(meta.method).toBe('POST')
        expect(meta.path).toBe('/access/simulate')
    })

    it('reads a bounded decision page and normalises the decision time', async () => {
        const { service, decisions } = makeService()

        const page = await Effect.runPromise(service.decisions(20))

        expect(decisions).toHaveBeenCalledWith({ query: { limit: 20 } })
        expect(page.bounded).toBe(5000)
        expect(page.items[0]?.at).toBe('2026-12-12T10:00:00.000Z')
        expect(page.items[0]?.scope).toBe('project')
        expect(page.items[0]?.enforced).toBe(true)
    })
})
