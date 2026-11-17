import { describe, expect, it } from 'vitest'

import {
    formatBytes,
    formatDuration,
    formatPercent,
    formatPercentWhole,
} from './quantity'
import { formatRelative } from './relative'

const NOW = Date.parse('2026-11-15T12:00:00Z')

describe('formatRelative', () => {
    it('counts one way: just now, seconds, minutes, hours, days', () => {
        expect(formatRelative(NOW, NOW)).toBe('just now')
        expect(formatRelative(NOW - 44_000, NOW)).toBe('just now')
        expect(formatRelative(NOW - 45_000, NOW)).toBe('45s ago')
        expect(formatRelative(NOW - 3 * 60_000, NOW)).toBe('3 min ago')
        expect(formatRelative(NOW - 2 * 3_600_000, NOW)).toBe('2 h ago')
        expect(formatRelative(NOW - 5 * 86_400_000, NOW)).toBe('5 d ago')
    })

    it('clamps clock skew and tolerates junk', () => {
        expect(formatRelative(NOW + 5_000, NOW)).toBe('just now')
        expect(formatRelative(null, NOW)).toBe('—')
        expect(formatRelative('nope', NOW)).toBe('—')
    })
})

describe('formatBytes', () => {
    it('uses IEC units, never KB', () => {
        expect(formatBytes(1536)).toBe('1.5 KiB')
        expect(formatBytes(250 * 1024 * 1024)).toBe('250 MiB')
        expect(formatBytes(512)).toBe('512 B')
        expect(formatBytes(null)).toBe('—')
        expect(formatBytes(-1)).toBe('—')
    })
})

describe('formatDuration', () => {
    it('pads only the seconds of a minute', () => {
        expect(formatDuration(45)).toBe('45s')
        expect(formatDuration(185)).toBe('3m 05s')
        expect(formatDuration(7800)).toBe('2h 10m')
        expect(formatDuration(100_800)).toBe('1d 4h')
        expect(formatDuration(undefined)).toBe('—')
    })
})

describe('formatPercent', () => {
    it('takes a fraction', () => {
        expect(formatPercent(0.042)).toBe('4.2%')
        expect(formatPercent(0.4)).toBe('40%')
        expect(formatPercentWhole(0.42)).toBe('42%')
        expect(formatPercent(null)).toBe('—')
    })
})
