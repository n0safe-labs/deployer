import { describe, expect, it } from 'vitest'

import {
    deploymentApprovalSchema,
    deploymentApprovalVoteDecisionSchema,
    deploymentBreakGlassContract,
} from './approval'

const DEPLOYMENT_ID = '2b6f0f9e-6b6a-4b1e-9f3a-1d2c3b4a5e6f'
const APPROVAL_ID = '8a0c1d2e-3f4a-4b5c-8d9e-0f1a2b3c4d5e'

describe('deployment approval contract', () => {
    it('parses an N-of-M request with its recorded votes', () => {
        const parsed = deploymentApprovalSchema.parse({
            id: APPROVAL_ID,
            deploymentId: DEPLOYMENT_ID,
            status: 'pending',
            requestedBy: null,
            requestedBySystem: 'system:github',
            requiredRole: 'maintainer',
            requiredApprovals: 2,
            approvals: 1,
            rejected: false,
            votes: [
                {
                    userId: 'user_1',
                    decision: 'approved',
                    comment: null,
                    decidedAt: '2026-12-08T22:00:00.000Z',
                },
            ],
            decidedBy: null,
            decidedAt: null,
            comment: null,
            expiresAt: '2026-12-09T22:00:00.000Z',
            createdAt: '2026-12-08T22:00:00.000Z',
            updatedAt: '2026-12-08T22:00:00.000Z',
        })

        expect(parsed.requiredApprovals).toBe(2)
        expect(parsed.approvals).toBe(1)
        expect(parsed.rejected).toBe(false)
        expect(parsed.votes).toHaveLength(1)
        // Caller-specific: the service sets them, the wire default omits them.
        expect(parsed.breakGlassAllowed).toBeUndefined()
        expect(parsed.canApprove).toBeUndefined()
    })

    it('accepts every vote decision and refuses an unknown one', () => {
        for (const decision of [
            'approved',
            'rejected',
            'break_glass',
        ] as const) {
            expect(deploymentApprovalVoteDecisionSchema.parse(decision)).toBe(
                decision
            )
        }
        expect(() =>
            deploymentApprovalVoteDecisionSchema.parse('abstained')
        ).toThrow()
    })

    it('requires a non-empty break-glass reason at the contract boundary', () => {
        const descriptor = (
            deploymentBreakGlassContract as unknown as {
                '~orpc': {
                    inputSchemas: readonly {
                        '~standard': {
                            validate: (
                                input: unknown
                            ) => Promise<{ issues?: unknown }>
                        }
                    }[]
                }
            }
        )['~orpc']
        const schema = descriptor.inputSchemas[0]
        if (schema === undefined) {
            throw new Error('the contract declares no input schema')
        }
        const validate = (body: unknown) =>
            schema['~standard'].validate({
                params: { id: DEPLOYMENT_ID },
                body,
            })

        return Promise.all([
            validate({ reason: 'production is down' }),
            validate({ reason: '' }),
        ]).then(([ok, empty]) => {
            expect(ok.issues).toBeUndefined()
            expect(empty.issues).toBeDefined()
        })
    })
})
