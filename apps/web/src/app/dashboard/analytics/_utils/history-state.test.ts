import { describe, expect, it } from 'vitest'

import {
    HISTORY_NOT_RECORDED_TITLE,
    notRecordedCopy,
    selectAnalyticsCardState,
} from './history-state'

describe('analytics card history state', () => {
    it('lets loading and error win over the data-source check', () => {
        expect(
            selectAnalyticsCardState({
                loading: true,
                error: false,
                dataSource: 'unavailable',
                hasData: false,
            })
        ).toBe('loading')
        expect(
            selectAnalyticsCardState({
                loading: false,
                error: true,
                dataSource: 'deployments',
                hasData: true,
            })
        ).toBe('error')
    })

    it('says "not recorded" when no source is recorded or the source failed', () => {
        for (const dataSource of [undefined, 'unavailable']) {
            expect(
                selectAnalyticsCardState({
                    loading: false,
                    error: false,
                    dataSource,
                    hasData: false,
                })
            ).toBe('not-recorded')
        }
    })

    it('never trusts rows that arrive with an unavailable source', () => {
        expect(
            selectAnalyticsCardState({
                loading: false,
                error: false,
                dataSource: 'unavailable',
                hasData: true,
            })
        ).toBe('not-recorded')
    })

    it('separates a recorded but quiet window from a recorded window', () => {
        expect(
            selectAnalyticsCardState({
                loading: false,
                error: false,
                dataSource: 'deployments',
                hasData: false,
            })
        ).toBe('empty')
        expect(
            selectAnalyticsCardState({
                loading: false,
                error: false,
                dataSource: 'deployments',
                hasData: true,
            })
        ).toBe('data')
    })

    it('states what will appear in the not-recorded copy', () => {
        const copy = notRecordedCopy('deployment counts appear per bucket.')
        expect(copy.title).toBe(HISTORY_NOT_RECORDED_TITLE)
        expect(copy.body).toContain('deployment counts appear per bucket.')
    })
})
