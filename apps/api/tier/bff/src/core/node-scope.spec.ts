import { describe, expect, it } from 'vitest'

import { assertNodeScope, nodeScopeError } from './node-scope'

describe('node scope', () => {
    it('allows the node the BFF is talking to', () => {
        expect(assertNodeScope('node-a', 'node-a')).toBeNull()
    })

    it('refuses a different node with a typed 409 naming both ids', () => {
        const error = assertNodeScope('node-b', 'node-a')

        expect(error).not.toBeNull()
        expect(error?.code).toBe('NODE_SCOPE_UNSUPPORTED')
        expect(error?.message).toContain('node-b')
        expect(error?.message).toContain('node-a')
        expect(error?.data).toEqual({
            requestedNodeId: 'node-b',
            targetNodeId: 'node-a',
            reason: 'node-mismatch',
        })
    })

    it('refuses when the target node is unknown', () => {
        const error = assertNodeScope('node-b', null)

        expect(error).not.toBeNull()
        expect(error?.code).toBe('NODE_SCOPE_UNSUPPORTED')
        expect(error?.message).toContain('node-b')
        expect(error?.message).toContain('unknown')
        expect(error?.data).toEqual({
            requestedNodeId: 'node-b',
            targetNodeId: null,
            reason: 'target-node-unknown',
        })
    })

    it('keeps an explicit refusal reason', () => {
        expect(nodeScopeError('node-b', 'node-a', 'custom').data.reason).toBe(
            'custom'
        )
    })
})
