import { describe, expect, it } from 'vitest'

import {
    EMPTY_TREE,
    type GroupNode,
    type ServiceNode,
    type SettingEntry,
    type TreeState,
} from '../../../core/types'

import { describeImpact, lockImpact } from './lock-impact'

const group = (id: string, parentId: string | null): GroupNode => ({
    id,
    parentId,
    slug: id,
    name: id,
    description: '',
    projectId: null,
    reserved: false,
})
const service = (id: string, groupId: string): ServiceNode => ({
    id,
    groupId,
    slug: id,
    name: id,
    projectId: null,
})
const entry = (
    id: string,
    nodeId: string,
    value: string,
    envKind: SettingEntry['envKind'] = null
): SettingEntry => ({
    id,
    nodeId,
    key: 'source.builder',
    value,
    enforced: false,
    envKind,
})

const state: TreeState = {
    ...EMPTY_TREE,
    groups: [group('root', null), group('pay', 'root'), group('inner', 'pay')],
    services: [
        service('api', 'pay'),
        service('web', 'inner'),
        service('docs', 'root'),
    ],
    settings: [
        entry('1', 'api', 'dockerfile'),
        entry('2', 'web', 'railpack'),
        entry('3', 'inner', 'dockerfile'),
        entry('4', 'docs', 'static'),
        entry('5', 'web', 'static', 'staging'),
    ],
}

describe('lockImpact', () => {
    it('counts what below sets differently, by groups and services', () => {
        expect(
            lockImpact(state, 'pay', 'source.builder', 'railpack', null, false)
        ).toEqual({ groups: 1, services: 1 })
    })

    it('does not count the node itself or anything outside it', () => {
        expect(
            lockImpact(
                state,
                'inner',
                'source.builder',
                'railpack',
                null,
                false
            )
        ).toEqual({ groups: 0, services: 0 })
    })

    it('does not count values that already match', () => {
        expect(
            lockImpact(
                state,
                'pay',
                'source.builder',
                'dockerfile',
                null,
                false
            )
        ).toEqual({ groups: 0, services: 1 })
    })

    it('counts a value scoped to the kind being locked, and ignores other kinds', () => {
        expect(
            lockImpact(
                state,
                'inner',
                'source.builder',
                'railpack',
                'staging',
                false
            )
        ).toEqual({ groups: 0, services: 1 })
        expect(
            lockImpact(
                state,
                'inner',
                'source.builder',
                'railpack',
                'production',
                false
            )
        ).toEqual({ groups: 0, services: 0 })
    })

    it('has no impact on a list that adds up', () => {
        expect(
            lockImpact(state, 'pay', 'source.builder', 'railpack', null, true)
        ).toEqual({ groups: 0, services: 0 })
    })
})

describe('describeImpact', () => {
    it('reads as plain counts', () => {
        expect(describeImpact({ groups: 0, services: 3 })).toBe('3 services')
        expect(describeImpact({ groups: 1, services: 0 })).toBe('1 group')
        expect(describeImpact({ groups: 1, services: 2 })).toBe(
            '1 group and 2 services'
        )
    })
})
