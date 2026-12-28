import { Logger } from '@nestjs/common'
import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { ControlPlaneLeaderService } from '@deployer/shared/core/modules/database/services/control-plane-leader.service'

import {
    STATUS_CHECK_SWEEP_LEASE,
    statusCheckSweep,
} from './status-check-scheduler'
import { StatusChecksService } from '../status-checks/status-checks.service'

async function runSweep(
    acquires: boolean,
    acquireError?: unknown
): Promise<{
    readonly runOnce: ReturnType<typeof vi.fn>
    readonly tryAcquire: ReturnType<typeof vi.fn>
}> {
    const runOnce = vi.fn(() => Effect.void)
    const isLeader = vi.fn(() => acquires)
    const tryAcquire = vi.fn(() =>
        acquireError === undefined
            ? Effect.succeed(acquires)
            : Effect.fail(acquireError)
    )
    await Effect.runPromise(
        statusCheckSweep().pipe(
            Effect.provideService(StatusChecksService, {
                runOnce,
            } as never),
            Effect.provideService(ControlPlaneLeaderService, {
                isLeader,
                tryAcquire,
                release: () => Effect.void,
            } as never)
        ) as Effect.Effect<void, unknown>
    )
    return { runOnce, tryAcquire }
}

describe('statusCheckSweep lease gating', () => {
    it('sweeps only after the named lease is acquired or refreshed', async () => {
        const { runOnce, tryAcquire } = await runSweep(true)
        expect(tryAcquire).toHaveBeenCalledWith(STATUS_CHECK_SWEEP_LEASE)
        expect(runOnce).toHaveBeenCalledTimes(1)
    })

    it('stays quiet on a follower whose peer holds the lease', async () => {
        const { runOnce, tryAcquire } = await runSweep(false)
        expect(tryAcquire).toHaveBeenCalledWith(STATUS_CHECK_SWEEP_LEASE)
        expect(runOnce).not.toHaveBeenCalled()
    })

    it('warns once for repeated identical lease failures with a sanitized cause and keeps retrying', async () => {
        const warn = vi
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined)
        try {
            const error = new Error(
                'lease denied postgres://u:supersecret@db/fleet password=hunter2'
            )
            const first = await runSweep(false, error)
            const second = await runSweep(false, error)
            expect(first.runOnce).not.toHaveBeenCalled()
            expect(second.runOnce).not.toHaveBeenCalled()
            expect(warn).toHaveBeenCalledTimes(1)
            const message = String(warn.mock.calls[0]?.[0])
            expect(message).toContain('lease acquire failed:')
            expect(message).not.toContain('supersecret')
            expect(message).not.toContain('hunter2')

            const changed = await runSweep(
                false,
                new Error('lease denied 2')
            )
            expect(changed.runOnce).not.toHaveBeenCalled()
            expect(warn).toHaveBeenCalledTimes(2)

            await runSweep(false)
            await runSweep(true)
            expect(warn).toHaveBeenCalledTimes(2)
        } finally {
            warn.mockRestore()
        }
    })
})
