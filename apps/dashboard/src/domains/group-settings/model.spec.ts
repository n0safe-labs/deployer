import { describe, expect, it } from 'vitest'

import type { GroupSettingAllowView } from '@deployer/bff-contracts'

import { groupSettingsCopy } from './copy'
import {
    allowsAtLevel,
    allowTextFor,
    explainActionLabel,
    explainStepLine,
    panelViolations,
} from './model'

const violation = {
    code: 'not_allowed',
    groupId: 'shop',
    groupName: 'Shop',
    key: 'runtime.replicas',
    envKind: null,
    value: 4,
    policyGroupId: 'root',
    policyGroupName: 'Company',
    message: 'Shop holds 4, which Company does not allow.',
}

describe('group settings panel model', () => {
    it('formats values and range allows and the additive explain actions', () => {
        expect(
            allowTextFor({ kind: 'values', values: ['rolling', 'canary'] })
        ).toBe('Only: rolling, canary')
        expect(allowTextFor({ kind: 'range', min: 2, max: 10 })).toBe(
            'Between 2 and 10'
        )
        expect(allowTextFor({ kind: 'range', max: 5 })).toBe('5 or less')
        expect(explainActionLabel('narrowed')).toBe(
            groupSettingsCopy.actionNarrowed
        )
        expect(explainActionLabel('skip-excluded')).toBe(
            groupSettingsCopy.actionSkipExcluded
        )
        expect(
            explainStepLine({
                groupId: 'root',
                name: 'Company',
                action: 'narrowed',
                allow: { kind: 'range', min: 1, max: 3 },
            })
        ).toContain('Company')
        expect(
            explainStepLine({
                groupId: 'root',
                name: 'Company',
                action: 'narrowed',
                allow: { kind: 'range', min: 1, max: 3 },
            })
        ).toContain('Between 1 and 3')
    })

    it('merges and dedupes server violations and filters allows per level', () => {
        expect(panelViolations({ violations: [violation] }, undefined)).toEqual(
            [violation]
        )
        expect(
            panelViolations({ violations: [violation] }, [
                violation,
                { ...violation, message: 'duplicate' },
            ])
        ).toEqual([violation])
        expect(panelViolations({ violations: [] }, undefined)).toEqual([])
        const allows = [
            {
                id: 'a1',
                groupId: 'root',
                key: 'runtime.replicas',
                envKind: null,
                allow: { kind: 'range', min: 1, max: 3 },
            },
        ] satisfies GroupSettingAllowView[]
        expect(allowsAtLevel({ allows }, 'root')).toEqual(allows)
        expect(allowsAtLevel({ allows: undefined }, 'root')).toEqual([])
    })
})
