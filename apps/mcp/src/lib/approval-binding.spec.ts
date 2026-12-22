import { createHash } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { canonicalJson } from '@deployer/shared-utils/canonical-json'
import { sha256Hex } from '@deployer/shared-utils/hash-node'

import {
    approvalActionHash,
    approvalBindingFor,
    sameApprovalBinding,
} from './approval-binding'

const RESOURCE_HASH = 'a'.repeat(64)

describe('approvalActionHash', () => {
    it('matches identity approvalActionHash for fixed inputs', () => {
        const expected = createHash('sha256')
            .update(
                [
                    'approval.action',
                    'mcp.deployments.trigger',
                    's1',
                    RESOURCE_HASH,
                ].join('\u0000')
            )
            .digest('hex')
        expect(expected).toBe(
            '82062eb2bddf3355362c632f45bbc34328653593b98afcceed785b468e9e34a0'
        )
        expect(
            approvalActionHash('mcp.deployments.trigger', 's1', RESOURCE_HASH)
        ).toBe(expected)
    })
})

describe('approvalBindingFor', () => {
    it('binds tool, primary target and canonical action resource hash', () => {
        const action = {
            serviceId: 's1',
            environmentId: 'env-prod',
            branch: 'main',
        }
        const binding = approvalBindingFor('deployments.trigger', action)
        const resourceHash = sha256Hex(canonicalJson(action))
        expect(binding).toEqual({
            actionType: 'mcp.deployments.trigger',
            actionId: 's1',
            resourceHash,
            actionHash: approvalActionHash(
                'mcp.deployments.trigger',
                's1',
                resourceHash
            ),
        })
        expect(binding.actionHash).toMatch(/^[a-f0-9]{64}$/u)
    })

    it('is stable across key order and ignores approve/planHash control fields', () => {
        const first = approvalBindingFor('deployments.scale', {
            serviceId: 's1',
            replicas: 3,
        })
        const second = approvalBindingFor('deployments.scale', {
            replicas: 3,
            serviceId: 's1',
            approve: true,
            planHash: 'f'.repeat(64),
        })
        expect(second).toEqual(first)
        expect(
            sameApprovalBinding(
                first,
                approvalBindingFor('deployments.scale', {
                    serviceId: 's1',
                    replicas: 4,
                })
            )
        ).toBe(false)
    })

    it('chooses actionId from serviceId, releaseId, releaseSetId, else runtime', () => {
        expect(
            approvalBindingFor('deployments.scale', { serviceId: 'svc' })
                .actionId
        ).toBe('svc')
        expect(
            approvalBindingFor('deployments.rollback', {
                releaseId: 'rel',
                targetId: 'rel-old',
            }).actionId
        ).toBe('rel')
        expect(
            approvalBindingFor('releaseSets.rollback', {
                releaseSetId: 'set',
            }).actionId
        ).toBe('set')
        expect(
            approvalBindingFor('releaseSets.create', {
                serviceIds: ['s1'],
                environment: 'production',
            }).actionId
        ).toBe('runtime')
        expect(
            approvalBindingFor('runtime.call', {
                method: 'POST',
                path: '/api/v1/logs/emit',
            }).actionId
        ).toBe('runtime')
    })
})
