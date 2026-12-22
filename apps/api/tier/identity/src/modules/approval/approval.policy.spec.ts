import { describe, expect, it } from 'vitest'

import { isPermission } from '@deployer/auth/authz'

import {
    APPROVAL_ACTION_POLICIES,
    approvalActionPolicyFor,
} from './approval.policy'

const MCP_POLICIES = {
    'mcp.deployments.trigger': 'deployment:create',
    'mcp.deployments.rollback': 'deployment:rollback',
    'mcp.deployments.scale': 'service:update',
    'mcp.deployments.cancel': 'deployment:cancel',
    'mcp.deployments.retry': 'deployment:create',
    'mcp.deployments.promote': 'deployment:promote',
    'mcp.releaseSets.create': 'deployment:create',
    'mcp.releaseSets.rollback': 'deployment:rollback',
    'mcp.runtime.call': 'container:exec',
} as const

describe('approval action policy', () => {
    it('declares a non-bypassable policy for every MCP write action type', () => {
        for (const [actionType, permission] of Object.entries(MCP_POLICIES)) {
            expect(isPermission(permission)).toBe(true)
            expect(approvalActionPolicyFor(actionType)).toEqual({
                actionType,
                permission,
                requiredApprovals: 1,
                ttlSec: 3_600,
                allowCapableBypass: false,
            })
        }
        expect(
            Object.keys(APPROVAL_ACTION_POLICIES)
                .filter((key) => key.startsWith('mcp.'))
                .sort()
        ).toEqual(Object.keys(MCP_POLICIES).sort())
    })

    it('declares the elevation and break-glass action policies without capable bypass', () => {
        expect(approvalActionPolicyFor('access.elevation.grant')).toEqual({
            actionType: 'access.elevation.grant',
            permission: 'role:assign',
            requiredApprovals: 1,
            ttlSec: 3_600,
            allowCapableBypass: false,
        })
        expect(approvalActionPolicyFor('access.break_glass')).toEqual({
            actionType: 'access.break_glass',
            permission: 'deployment:break-glass',
            requiredApprovals: 1,
            ttlSec: 3_600,
            allowCapableBypass: false,
        })
    })

    it('keeps the user.delete action policy with capable bypass', () => {
        expect(approvalActionPolicyFor('user.delete')).toEqual({
            actionType: 'user.delete',
            permission: 'user:delete',
            requiredApprovals: 1,
            ttlSec: 3_600,
            allowCapableBypass: true,
        })
    })
})
