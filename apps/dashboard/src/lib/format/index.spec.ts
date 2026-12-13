import { describe, expect, it } from 'vitest'

import * as format from './index'

describe('format barrel', () => {
    it('exports every formatter', () => {
        const expected = [
            'formatBytes',
            'formatClock',
            'formatDate',
            'formatDateTime',
            'formatDurationMs',
            'formatDurationSeconds',
            'formatInteger',
            'formatNumber',
            'formatPercent',
            'formatRelativeTime',
            'formatAbsoluteTime',
            'formatTime',
            'humanizeDateTime',
            'humanizeStamps',
            'humanizeTimestamps',
            'textValue',
        ] as const
        for (const name of expected) {
            expect(typeof format[name]).toBe('function')
        }
    })
})
