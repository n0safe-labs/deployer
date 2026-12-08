import { describe, expect, it } from 'vitest'

import {
    APPROVAL_JOB_HOLD_AVAILABLE_AT,
    DEPLOYMENT_APPROVAL_BREAK_GLASS_CAPABILITY,
    approvalDecisionProblem,
    approvalExpiryFrom,
    approvalPolicyProblem,
    breakGlassAuditEvent,
    canDecideDeploymentApproval,
    canUseDeploymentBreakGlass,
    deploymentApprovalNotification,
    isApprovalExpired,
    isApprovalExpiringSoon,
    requiresProductionApproval,
    resolveDeploymentApprovalPolicy,
    type DeploymentApprovalPolicyInput,
} from './deployment-approval.policy'

const NOW = new Date('2026-11-19T10:00:00.000Z')

function policy(
    overrides: Partial<DeploymentApprovalPolicyInput> = {}
): ReturnType<typeof resolveDeploymentApprovalPolicy> {
    return resolveDeploymentApprovalPolicy({
        environmentName: 'staging',
        isProduction: false,
        environmentRequireApproval: undefined,
        projectRequireApprovalForProduction: undefined,
        approvalSetting: undefined,
        approversSetting: undefined,
        ...overrides,
    })
}

describe('deployment approval policy', () => {
    it('parks only a production deploy whose project turned the gate on', () => {
        expect(
            requiresProductionApproval({
                environment: 'production',
                requireApprovalForProduction: true,
            })
        ).toBe(true)
        expect(
            requiresProductionApproval({
                environment: 'production',
                requireApprovalForProduction: undefined,
            })
        ).toBe(false)
        expect(
            requiresProductionApproval({
                environment: 'staging',
                requireApprovalForProduction: true,
            })
        ).toBe(false)
        expect(
            requiresProductionApproval({
                environment: 'preview',
                requireApprovalForProduction: true,
            })
        ).toBe(false)
    })

    it('expires a pending request at its deadline and never an already decided one', () => {
        expect(
            isApprovalExpired(
                {
                    status: 'pending',
                    expiresAt: new Date(NOW.getTime() - 1).toISOString(),
                },
                NOW
            )
        ).toBe(true)
        expect(
            isApprovalExpired(
                {
                    status: 'pending',
                    expiresAt: new Date(NOW.getTime() + 1).toISOString(),
                },
                NOW
            )
        ).toBe(false)
        expect(
            isApprovalExpired(
                {
                    status: 'approved',
                    expiresAt: new Date(NOW.getTime() - 1).toISOString(),
                },
                NOW
            )
        ).toBe(false)
        expect(
            isApprovalExpired(
                {
                    status: 'expired',
                    expiresAt: new Date(NOW.getTime() + 1).toISOString(),
                },
                NOW
            )
        ).toBe(true)
    })

    it('gives a request a deadline 24h out by default', () => {
        expect(approvalExpiryFrom(NOW).toISOString()).toBe(
            '2026-11-20T10:00:00.000Z'
        )
    })

    it('lets an owner or maintainer decide, never a deployer, member or stranger', () => {
        for (const role of ['owner', 'maintainer'] as const) {
            expect(
                canDecideDeploymentApproval({
                    role,
                    soleProjectMember: false,
                    isRequester: false,
                })
            ).toBe(true)
        }
        for (const role of ['deployer', 'member', null] as const) {
            expect(
                canDecideDeploymentApproval({
                    role,
                    soleProjectMember: true,
                    isRequester: false,
                })
            ).toBe(false)
        }
    })

    it('refuses self-approval unless the requester is the project’s only member', () => {
        expect(
            canDecideDeploymentApproval({
                role: 'owner',
                soleProjectMember: false,
                isRequester: true,
            })
        ).toBe(false)
        expect(
            canDecideDeploymentApproval({
                role: 'owner',
                soleProjectMember: true,
                isRequester: true,
            })
        ).toBe(true)
        expect(
            canDecideDeploymentApproval({
                role: 'maintainer',
                soleProjectMember: false,
                isRequester: true,
            })
        ).toBe(false)
    })

    it('holds a parked job at a date no claimant reaches', () => {
        expect(new Date(APPROVAL_JOB_HOLD_AVAILABLE_AT).getUTCFullYear()).toBe(
            9999
        )
    })
})

describe('resolveDeploymentApprovalPolicy — the three sources', () => {
    it('parks a staging or development environment that asks for approval itself', () => {
        for (const environmentName of ['staging', 'development', 'preview']) {
            const resolved = policy({
                environmentName,
                environmentRequireApproval: true,
            })
            expect(resolved.required).toBe(true)
            expect(resolved.sources).toEqual(['environment'])
        }
        expect(
            policy({
                environmentName: 'production',
                isProduction: true,
                environmentRequireApproval: true,
            })
        ).toMatchObject({ required: true, sources: ['environment'] })
        expect(policy({ environmentRequireApproval: false }).required).toBe(
            false
        )
        expect(policy({ environmentRequireApproval: null }).required).toBe(
            false
        )
    })

    it('parks any environment when the group setting is on', () => {
        for (const approvalSetting of [true, 2, { required: true }]) {
            const resolved = policy({
                environmentName: 'development',
                approvalSetting,
            })
            expect(resolved.required).toBe(true)
            expect(resolved.sources).toEqual(['group'])
        }
        for (const approvalSetting of [
            false,
            0,
            { required: false },
            undefined,
            'yes',
        ]) {
            expect(policy({ approvalSetting }).required).toBe(false)
        }
    })

    it('keeps the project production flag gated to production', () => {
        expect(
            policy({
                environmentName: 'production',
                isProduction: true,
                projectRequireApprovalForProduction: true,
            })
        ).toMatchObject({ required: true, sources: ['project'] })
        expect(
            policy({
                environmentName: 'staging',
                isProduction: false,
                projectRequireApprovalForProduction: true,
            }).required
        ).toBe(false)
        expect(
            policy({
                environmentName: 'production',
                isProduction: true,
                projectRequireApprovalForProduction: false,
            }).required
        ).toBe(false)
    })

    it('reports every source that fired, in environment/group/project order', () => {
        expect(
            policy({
                environmentName: 'production',
                isProduction: true,
                environmentRequireApproval: true,
                approvalSetting: true,
                projectRequireApprovalForProduction: true,
            }).sources
        ).toEqual(['environment', 'group', 'project'])
        expect(
            policy({
                environmentName: 'production',
                isProduction: true,
                approvalSetting: true,
                projectRequireApprovalForProduction: true,
            }).sources
        ).toEqual(['group', 'project'])
        expect(
            policy({
                environmentName: 'staging',
                isProduction: false,
                environmentRequireApproval: true,
                projectRequireApprovalForProduction: true,
            }).sources
        ).toEqual(['environment'])
    })

    it('requires a maintainer, which an owner also satisfies', () => {
        expect(policy({ approvalSetting: true }).requiredRole).toBe(
            'maintainer'
        )
    })
})

describe('resolveDeploymentApprovalPolicy — approver count', () => {
    it('clamps the configured count to 1-10', () => {
        const withApprovers = (approversSetting: unknown): number =>
            policy({ approvalSetting: true, approversSetting }).approvers
        expect(withApprovers(undefined)).toBe(1)
        expect(withApprovers(0)).toBe(1)
        expect(withApprovers(1)).toBe(1)
        expect(withApprovers(3)).toBe(3)
        expect(withApprovers(10)).toBe(10)
        expect(withApprovers(11)).toBe(10)
        expect(withApprovers(42)).toBe(10)
        expect(withApprovers(-4)).toBe(1)
        expect(withApprovers(3.9)).toBe(3)
    })

    it('accepts a numeric string, an object and the legacy boolean', () => {
        expect(
            policy({ approvalSetting: true, approversSetting: '4' }).approvers
        ).toBe(4)
        expect(
            policy({ approvalSetting: true, approversSetting: '99' }).approvers
        ).toBe(10)
        expect(
            policy({
                approvalSetting: true,
                approversSetting: 'nope',
            }).approvers
        ).toBe(1)
        expect(
            policy({
                approvalSetting: true,
                approversSetting: { approvers: 8 },
            }).approvers
        ).toBe(8)
        expect(
            policy({
                approvalSetting: true,
                approversSetting: { count: 2 },
            }).approvers
        ).toBe(2)
        expect(
            policy({
                approvalSetting: true,
                approversSetting: { requiredApprovals: 5 },
            }).approvers
        ).toBe(5)
        expect(
            policy({ approvalSetting: true, approversSetting: {} }).approvers
        ).toBe(1)
        expect(
            policy({ approvalSetting: true, approversSetting: true }).approvers
        ).toBe(1)
    })

    it('reports zero approvers when no source requires approval', () => {
        expect(policy({ approversSetting: 5 }).approvers).toBe(0)
    })
})

describe('per-environment allow-list and delegation', () => {
    it('narrows a production approval to the environment allow-list', () => {
        const resolved = policy({
            environmentName: 'production',
            isProduction: true,
            approvalSetting: true,
            environmentApproversSetting: {
                production: { allowList: ['owner-1', 'maintainer-2'] },
            },
        })
        expect(resolved.allowList).toEqual(['owner-1', 'maintainer-2'])

        expect(
            canDecideDeploymentApproval({
                role: 'maintainer',
                soleProjectMember: false,
                isRequester: false,
                allowList: resolved.allowList,
                userId: 'maintainer-2',
            })
        ).toBe(true)
        expect(
            canDecideDeploymentApproval({
                role: 'owner',
                soleProjectMember: false,
                isRequester: false,
                allowList: resolved.allowList,
                userId: 'owner-9',
            })
        ).toBe(false)
    })

    it('lets a named delegate decide, including one without a project role', () => {
        const delegations = {
            'delegate-1': ['owner-1'],
        }
        expect(
            canDecideDeploymentApproval({
                role: 'deployer',
                soleProjectMember: false,
                isRequester: false,
                allowList: ['owner-1'],
                delegations,
                userId: 'delegate-1',
            })
        ).toBe(true)
        expect(
            canDecideDeploymentApproval({
                role: 'deployer',
                soleProjectMember: false,
                isRequester: false,
                allowList: ['owner-1'],
                delegations,
                userId: 'stranger',
            })
        ).toBe(false)
    })

    it('still refuses a delegate approving their own request', () => {
        const problem = approvalDecisionProblem({
            role: 'owner',
            soleProjectMember: false,
            isRequester: true,
            alreadyDecided: false,
            allowList: ['owner-1'],
            delegations: { 'delegate-1': ['owner-1'] },
            userId: 'delegate-1',
        })
        expect(problem).toMatch(/requested/)
    })

    it('reads delegations from the policy settings', () => {
        const resolved = policy({
            approvalSetting: true,
            delegationsSetting: { 'delegate-1': 'owner-1' },
        })
        expect(resolved.delegations).toEqual({
            'delegate-1': ['owner-1'],
        })
    })
})

describe('approval notifications', () => {
    const approval = {
        id: 'approval-1',
        deploymentId: 'deployment-1',
        requestedBy: 'user-1',
        expiresAt: new Date(NOW.getTime() + 30 * 60 * 1000).toISOString(),
        requiredApprovals: 2,
        approvals: 1,
    }

    it('builds an approval aggregate the catalogue can link to', () => {
        const event = deploymentApprovalNotification({
            eventType: 'approval.requested',
            approval,
            serviceId: 'service-1',
            environment: 'production',
            now: NOW,
        })
        expect(event).toMatchObject({
            eventType: 'approval.requested',
            aggregateType: 'approval',
            aggregateId: 'approval-1',
            payload: {
                approvalId: 'approval-1',
                deploymentId: 'deployment-1',
                serviceId: 'service-1',
                environment: 'production',
                requiredApprovals: 2,
                approvals: 1,
            },
        })
    })

    it('warns only once inside the hour, and never for a settled request', () => {
        expect(
            isApprovalExpiringSoon({ ...approval, status: 'pending' }, NOW)
        ).toBe(true)
        expect(
            isApprovalExpiringSoon(
                {
                    ...approval,
                    status: 'pending',
                    expiresAt: new Date(
                        NOW.getTime() + 2 * 60 * 60 * 1000
                    ).toISOString(),
                },
                NOW
            )
        ).toBe(false)
        expect(
            isApprovalExpiringSoon({ ...approval, status: 'approved' }, NOW)
        ).toBe(false)
    })
})

describe('approvalDecisionProblem', () => {
    it('allows an eligible decider who has not decided yet', () => {
        expect(
            approvalDecisionProblem({
                role: 'maintainer',
                soleProjectMember: false,
                isRequester: false,
                alreadyDecided: false,
            })
        ).toBeNull()
    })

    it('refuses a second decision on the same request', () => {
        expect(
            approvalDecisionProblem({
                role: 'owner',
                soleProjectMember: false,
                isRequester: false,
                alreadyDecided: true,
            })
        ).toMatch(/already been decided/)
    })

    it('names the role refusal and the self-decision refusal', () => {
        expect(
            approvalDecisionProblem({
                role: 'deployer',
                soleProjectMember: false,
                isRequester: false,
                alreadyDecided: false,
            })
        ).toMatch(/owner or maintainer/)
        expect(
            approvalDecisionProblem({
                role: 'owner',
                soleProjectMember: false,
                isRequester: true,
                alreadyDecided: false,
            })
        ).toMatch(/requested/)
        expect(
            approvalDecisionProblem({
                role: 'owner',
                soleProjectMember: true,
                isRequester: true,
                alreadyDecided: false,
            })
        ).toBeNull()
    })
})

describe('approvalPolicyProblem', () => {
    it('allows one approver with one eligible decider', () => {
        expect(
            approvalPolicyProblem({
                approvers: 1,
                eligibleApprovers: 1,
                soleProjectMember: false,
            })
        ).toBeNull()
    })

    it('allows as many approvers as there are eligible deciders', () => {
        expect(
            approvalPolicyProblem({
                approvers: 3,
                eligibleApprovers: 3,
                soleProjectMember: false,
            })
        ).toBeNull()
    })

    it('refuses a count the project cannot reach', () => {
        expect(
            approvalPolicyProblem({
                approvers: 3,
                eligibleApprovers: 2,
                soleProjectMember: false,
            })
        ).toBe(
            "3 distinct approvals are required, but only 2 project member(s) can decide this request; add collaborators or lower 'Approvers required'."
        )
    })

    it('refuses a multi-approver gate on a one-member project even when the count claims enough', () => {
        expect(
            approvalPolicyProblem({
                approvers: 2,
                eligibleApprovers: 2,
                soleProjectMember: true,
            })
        ).toBe(
            "This project has one member, so 2 distinct approvers can never be satisfied; add a collaborator or lower 'Approvers required'."
        )
    })

    it('does not refuse a policy that needs no approval', () => {
        for (const approvers of [0, -1]) {
            expect(
                approvalPolicyProblem({
                    approvers,
                    eligibleApprovers: 0,
                    soleProjectMember: true,
                })
            ).toBeNull()
        }
    })
})

describe('break glass', () => {
    it('needs the capability or the owner role', () => {
        expect(
            canUseDeploymentBreakGlass({
                capability: DEPLOYMENT_APPROVAL_BREAK_GLASS_CAPABILITY,
                role: 'deployer',
            })
        ).toBe(true)
        expect(
            canUseDeploymentBreakGlass({ capability: null, role: 'owner' })
        ).toBe(true)
        expect(
            canUseDeploymentBreakGlass({
                capability: null,
                role: 'maintainer',
            })
        ).toBe(false)
        expect(
            canUseDeploymentBreakGlass({
                capability: 'deployment:other',
                role: 'maintainer',
            })
        ).toBe(false)
        expect(
            canUseDeploymentBreakGlass({ capability: undefined, role: null })
        ).toBe(false)
    })

    it('builds a plain serialisable audit event', () => {
        expect(
            breakGlassAuditEvent({
                deploymentId: 'deployment-1',
                actorId: 'user-1',
                scope: 'freeze',
                reason: 'Year-end freeze',
                at: NOW,
            })
        ).toEqual({
            action: 'deployment.break_glass',
            scope: 'freeze',
            deploymentId: 'deployment-1',
            actorId: 'user-1',
            reason: 'Year-end freeze',
            at: '2026-11-19T10:00:00.000Z',
        })
        expect(
            breakGlassAuditEvent({
                scope: 'approval',
                reason: 'Urgent fix',
                at: NOW.toISOString(),
            })
        ).toEqual({
            action: 'deployment.break_glass',
            scope: 'approval',
            deploymentId: null,
            actorId: null,
            reason: 'Urgent fix',
            at: '2026-11-19T10:00:00.000Z',
        })
    })
})
