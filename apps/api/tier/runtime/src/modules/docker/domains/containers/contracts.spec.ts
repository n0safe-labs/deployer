import { describe, expect, it } from 'vitest'

import { dockerContract } from '@deployer/runtime-contracts/modules/docker'
import {
    dockerContainerMetricHistoryQuerySchema,
    dockerContainerProcessSignalBodySchema,
    dockerContainerTerminalHistoryQuerySchema,
    dockerContainerTerminalResizeBodySchema,
    dockerContainerTerminalSessionsQuerySchema,
    dockerContainerWriteFileBodySchema,
} from '@deployer/runtime-contracts/modules/docker/containers/shared'

describe('G10 container runtime contracts', () => {
    it('accepts only allowlisted process signals and positive pids', () => {
        for (const signal of [
            'SIGTERM',
            'SIGKILL',
            'SIGHUP',
            'SIGINT',
            'SIGUSR1',
            'SIGUSR2',
            'SIGSTOP',
            'SIGCONT',
        ]) {
            expect(
                dockerContainerProcessSignalBodySchema.safeParse({
                    containerId: 'c1',
                    pid: 42,
                    signal,
                }).success
            ).toBe(true)
        }
        expect(
            dockerContainerProcessSignalBodySchema.safeParse({
                containerId: 'c1',
                pid: 0,
                signal: 'SIGTERM',
            }).success
        ).toBe(false)
        expect(
            dockerContainerProcessSignalBodySchema.safeParse({
                containerId: 'c1',
                pid: 42,
                signal: 'SIGSEGV',
            }).success
        ).toBe(false)
    })

    it('bounds terminal resize dimensions', () => {
        expect(
            dockerContainerTerminalResizeBodySchema.safeParse({
                sessionId: 's1',
                cols: 2,
                rows: 1,
            }).success
        ).toBe(true)
        expect(
            dockerContainerTerminalResizeBodySchema.safeParse({
                sessionId: 's1',
                cols: 500,
                rows: 200,
            }).success
        ).toBe(true)
        expect(
            dockerContainerTerminalResizeBodySchema.safeParse({
                sessionId: 's1',
                cols: 501,
                rows: 200,
            }).success
        ).toBe(false)
        expect(
            dockerContainerTerminalResizeBodySchema.safeParse({
                sessionId: 's1',
                cols: 80,
                rows: 201,
            }).success
        ).toBe(false)
    })

    it('accepts utf8/base64 file writes and refuses oversized payloads', () => {
        expect(
            dockerContainerWriteFileBodySchema.safeParse({
                containerId: 'c1',
                path: '/a.txt',
                content: 'hello',
            }).success
        ).toBe(true)
        expect(
            dockerContainerWriteFileBodySchema.safeParse({
                containerId: 'c1',
                path: '/a.bin',
                content: 'AA==',
                encoding: 'base64',
            }).success
        ).toBe(true)
        expect(
            dockerContainerWriteFileBodySchema.safeParse({
                containerId: 'c1',
                path: '/a.bin',
                content: 'AA==',
                encoding: 'hex',
            }).success
        ).toBe(false)
        expect(
            dockerContainerWriteFileBodySchema.safeParse({
                containerId: 'c1',
                path: '/a.txt',
                content: 'a'.repeat(7_000_001),
            }).success
        ).toBe(false)
    })

    it('bounds metric history and terminal history queries', () => {
        expect(
            dockerContainerMetricHistoryQuerySchema.safeParse({
                containerId: 'c1',
                limit: 2_000,
            }).success
        ).toBe(true)
        expect(
            dockerContainerMetricHistoryQuerySchema.safeParse({
                containerId: 'c1',
                limit: 2_001,
            }).success
        ).toBe(false)
        expect(
            dockerContainerTerminalSessionsQuerySchema.safeParse({
                containerId: 'c1',
                limit: 101,
            }).success
        ).toBe(false)
        expect(
            dockerContainerTerminalHistoryQuerySchema.safeParse({
                sessionId: 's1',
                afterSequence: 0,
                limit: 500,
            }).success
        ).toBe(true)
        expect(
            dockerContainerTerminalHistoryQuerySchema.safeParse({
                sessionId: 's1',
                limit: 501,
            }).success
        ).toBe(false)
    })

    it('mounts the new procedures in the container router', () => {
        const containers = dockerContract.containers
        expect(containers.processes.signal).toBeDefined()
        expect(containers.metricsHistory).toBeDefined()
        expect(containers.terminal.resize).toBeDefined()
        expect(containers.terminal.sessions).toBeDefined()
        expect(containers.terminal.history).toBeDefined()
    })
})
