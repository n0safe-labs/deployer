import { describe, expect, it } from 'vitest'

import { setAllow, setSetting } from '../../core/state'
import { specOf } from '../../schema/default-schema'
import { resolveSetting } from '../../settings-previews/settings'
import { ROOT_ID, type TreeState } from '../../core/types'
import { buildLadder } from './ladder-model'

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
        groups: [
            g(ROOT_ID, null, 'acme'),
            g('pay', ROOT_ID, 'payments'),
            g('co', 'pay', 'checkout'),
        ],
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

describe('buildLadder narrowing', () => {
    it('carries each level allow, narrowed and skipped status from the policy ladder', () => {
        const rollout = specOf('releases.rollout')
        if (rollout === undefined) throw new Error('missing rollout spec')
        let s = setAllow(fixture(), ROOT_ID, 'releases.rollout', {
            kind: 'values',
            values: ['rolling', 'canary'],
        })
        s = setSetting(s, 'pay', 'releases.rollout', 'recreate')
        const rungs = buildLadder(
            s,
            'co',
            rollout,
            resolveSetting(s, 'co', 'releases.rollout')
        )
        const root = rungs.find((rung) => rung.id === ROOT_ID)
        expect(root).toMatchObject({
            narrowed: true,
            allow: { kind: 'values', values: ['rolling', 'canary'] },
        })
        const pay = rungs.find((rung) => rung.id === 'pay')
        expect(pay).toMatchObject({
            skipped: true,
            value: 'recreate',
        })
    })

    it('leaves an unrestricted ladder without narrowing fields set', () => {
        const rollout = specOf('releases.rollout')
        if (rollout === undefined) throw new Error('missing rollout spec')
        const s = setSetting(fixture(), 'pay', 'releases.rollout', 'rolling')
        const rungs = buildLadder(
            s,
            'pay',
            rollout,
            resolveSetting(s, 'pay', 'releases.rollout')
        )
        expect(rungs.find((rung) => rung.id === 'pay')).toMatchObject({
            narrowed: false,
            skipped: false,
        })
        expect(rungs.find((rung) => rung.id === ROOT_ID)?.allow).toBeUndefined()
    })
})
