import { describe, expect, it } from 'vitest'

import {
    containerMetricHistoryQuerySchema,
    containerProcessSignalBodySchema,
    containerTerminalHistoryQuerySchema,
    containerTerminalResizeBodySchema,
    containerWriteFileBodySchema,
} from '@deployer/bff-contracts'

describe('BFF container operator contracts (G10)', () => {
    it('validates process signals against the allowlist and positive pids', () => {
        expect(
            containerProcessSignalBodySchema.safeParse({
                containerId: 'c1',
                pid: 42,
                signal: 'SIGTERM',
            }).success
        ).toBe(true)
        expect(
            containerProcessSignalBodySchema.safeParse({
                containerId: 'c1',
                pid: -1,
                signal: 'SIGTERM',
            }).success
        ).toBe(false)
        expect(
            containerProcessSignalBodySchema.safeParse({
                containerId: 'c1',
                pid: 42,
                signal: 'SIGSEGV',
            }).success
        ).toBe(false)
    })

    it('bounds terminal resize and accepts only utf8/base64 file writes', () => {
        expect(
            containerTerminalResizeBodySchema.safeParse({
                sessionId: 's1',
                cols: 120,
                rows: 30,
            }).success
        ).toBe(true)
        expect(
            containerTerminalResizeBodySchema.safeParse({
                sessionId: 's1',
                cols: 1,
                rows: 30,
            }).success
        ).toBe(false)
        expect(
            containerTerminalResizeBodySchema.safeParse({
                sessionId: 's1',
                cols: 120,
                rows: 201,
            }).success
        ).toBe(false)
        expect(
            containerWriteFileBodySchema.safeParse({
                containerId: 'c1',
                path: '/a.bin',
                content: 'AA==',
                encoding: 'base64',
            }).success
        ).toBe(true)
        expect(
            containerWriteFileBodySchema.safeParse({
                containerId: 'c1',
                path: '/a.bin',
                content: 'AA==',
                encoding: 'hex',
            }).success
        ).toBe(false)
    })

    it('bounds history queries', () => {
        expect(
            containerMetricHistoryQuerySchema.safeParse({
                containerId: 'c1',
                since: '2026-01-01T00:00:00.000Z',
                limit: 2_000,
            }).success
        ).toBe(true)
        expect(
            containerMetricHistoryQuerySchema.safeParse({
                containerId: 'c1',
                limit: 2_001,
            }).success
        ).toBe(false)
        expect(
            containerTerminalHistoryQuerySchema.safeParse({
                sessionId: 's1',
                afterSequence: 2,
                limit: 500,
            }).success
        ).toBe(true)
        expect(
            containerTerminalHistoryQuerySchema.safeParse({
                sessionId: 's1',
                limit: 501,
            }).success
        ).toBe(false)
    })
})
