import { describe, expect, it } from 'vitest'

import {
    ALL_NODES_SCOPE,
    scopeDescription,
    scopeHref,
    scopeLabel,
} from './scope-model'

const NODE_SCOPE = {
    kind: 'node',
    id: 'node-1',
    name: 'alpha',
} as const

describe('fleet scope model', () => {
    it('names the whole fleet', () => {
        expect(ALL_NODES_SCOPE).toEqual({ kind: 'all' })
        expect(scopeLabel(ALL_NODES_SCOPE)).toBe('All nodes')
        expect(scopeDescription(ALL_NODES_SCOPE)).toBe(
            'Every node in the fleet'
        )
        expect(scopeHref(ALL_NODES_SCOPE)).toBeNull()
    })

    it('names and links a single node', () => {
        expect(scopeLabel(NODE_SCOPE)).toBe('alpha')
        expect(scopeDescription(NODE_SCOPE)).toBe('Only alpha')
        expect(scopeHref(NODE_SCOPE)).toBe('/fleet/nodes/node-1')
    })
})
