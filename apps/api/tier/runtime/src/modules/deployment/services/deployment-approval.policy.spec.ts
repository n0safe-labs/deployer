import { describe, expect, it } from 'vitest'

import {
    APPROVAL_JOB_HOLD_AVAILABLE_AT,
    approvalExpiryFrom,
    canDecideDeploymentApproval,
    isApprovalExpired,
    requiresProductionApproval,
} from './deployment-approval.policy'

const NOW = new Date('2026-11-19T10:00:00.000Z')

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
