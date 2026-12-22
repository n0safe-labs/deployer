import { describe, expect, it } from 'vitest'

import { setAllow, setSetting } from '../core/state'
import { specOf } from '../schema/default-schema'
import { EMPTY_CONTEXT } from '../schema/types'
import { ROOT_ID, type TreeState } from '../core/types'
import { visibleViolations, rowViolationOf } from './violations-view'

const g = (id: string, parentId: string | null, slug: string) => ({
    id,
    parentId,
    slug,
    name: slug,
    description: '',
    projectId: null,
    reserved: false,
})

function fixture(): TreeState {
    return {
        groups: [g(ROOT_ID, null, 'acme'), g('pay', ROOT_ID, 'payments')],
        services: [],
        settings: [],
        environments: [],
        serviceEnvironments: {},
        blueprints: [],
        ports: [],
        bindings: [],
        policies: [],
    }
}

describe('violations view model', () => {
    it('returns violations touching the node and row, with a stable code', () => {
        const rollout = specOf('releases.rollout')
        if (rollout === undefined) throw new Error('missing rollout spec')
        let s = setSetting(fixture(), 'pay', 'releases.rollout', 'recreate')
        s = setAllow(s, ROOT_ID, 'releases.rollout', {
            kind: 'values',
            values: ['rolling', 'canary'],
        })
        const items = visibleViolations(s, EMPTY_CONTEXT, [rollout], 'pay')
        expect(items).toHaveLength(1)
        expect(items[0]).toMatchObject({
            code: 'not_allowed',
            nodeId: 'pay',
            key: 'releases.rollout',
            policyNodeId: ROOT_ID,
        })
        expect(items[0]?.message).toContain('acme does not allow')
        expect(
            rowViolationOf(
                s,
                EMPTY_CONTEXT,
                [rollout],
                'pay',
                'releases.rollout'
            )
        ).toMatchObject({ code: 'not_allowed' })
        expect(
            rowViolationOf(
                s,
                EMPTY_CONTEXT,
                [rollout],
                'pay',
                'releases.approvals'
            )
        ).toBeNull()
        expect(visibleViolations(s, EMPTY_CONTEXT, [rollout], 'other')).toEqual(
            []
        )
    })
})
