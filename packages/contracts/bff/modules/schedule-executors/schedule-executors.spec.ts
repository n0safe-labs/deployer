import { describe, expect, it } from 'vitest'

import { bffScheduleExecutorsContract } from './schedule-executors'

describe('bff schedule executors contract', () => {
    it('mounts every executor procedure with declared error maps', () => {
        expect(Object.keys(bffScheduleExecutorsContract)).toEqual([
            'status',
            'operations',
            'configure',
            'update',
            'suspend',
            'resume',
            'trigger',
            'sync',
            'delete',
        ])
        expect(
            bffScheduleExecutorsContract.configure['~orpc'].errorMap
        ).toBeDefined()
        expect(
            bffScheduleExecutorsContract.delete['~orpc'].errorMap
        ).toBeDefined()
    })
})
