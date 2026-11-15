import { describe, expect, it } from 'vitest'

import {
    FAILURE_EXCERPT_LINES,
    deploymentFailure,
    deploymentProgressCopy,
    isDeploymentRetryable,
    type FailureLogLine,
} from '../deployment-failure'

const line = (over: Partial<FailureLogLine> = {}): FailureLogLine => ({
    level: 'info',
    message: 'step output',
    ...over,
})

describe('deployment failure copy', () => {
    it('names the stage a log line recorded', () => {
        const failure = deploymentFailure({
            status: 'failed',
            errorMessage: 'exit code 1',
            logs: [
                line({ message: 'cloning', phase: 'pulling_source' }),
                line({
                    level: 'error',
                    message: 'exit code 1',
                    phase: 'building',
                }),
            ],
        })
        expect(failure?.stage).toBe('while building the image')
        expect(failure?.cause).toBe('exit code 1')
        expect(failure?.bareMessage).toBe(false)
        expect(failure?.retryable).toBe(true)
    })

    it('does not invent a stage from a bare errorMessage', () => {
        const failure = deploymentFailure({
            status: 'failed',
            errorMessage: 'No Dockerfile at repository root',
        })
        expect(failure?.stage).toBeNull()
        expect(failure?.bareMessage).toBe(true)
        expect(failure?.cause).toBe('No Dockerfile at repository root')
    })

    it('falls back to the last error line when the row has no message', () => {
        const failure = deploymentFailure({
            status: 'failed',
            errorMessage: null,
            logs: [
                line({ level: 'error', message: 'first failure' }),
                line({ level: 'warn', message: 'retrying' }),
                line({
                    level: 'error',
                    message: 'second failure',
                    stage: 'deploy',
                }),
            ],
        })
        expect(failure?.cause).toBe('second failure')
        expect(failure?.stage).toBe('while deploying the container')
    })

    it('admits when nothing recorded a cause', () => {
        const failure = deploymentFailure({ status: 'failed' })
        expect(failure?.cause).toBe(
            'The run failed without recording an error message.'
        )
        expect(failure?.stage).toBeNull()
    })

    it('keeps the last lines of the run for the inline excerpt', () => {
        const logs = Array.from({ length: 40 }, (_, index) =>
            line({ message: `line ${String(index)}` })
        )
        const failure = deploymentFailure({ status: 'failed', logs })
        expect(failure?.excerpt).toHaveLength(FAILURE_EXCERPT_LINES)
        expect(failure?.excerpt[0]?.message).toBe('line 20')
        expect(failure?.excerpt.at(-1)?.message).toBe('line 39')
    })

    it('humanises an unknown stage instead of dropping it', () => {
        const failure = deploymentFailure({
            status: 'failed',
            logs: [line({ step: 'post_build' })],
        })
        expect(failure?.stage).toBe('during the "post_build" step')
    })

    it('falls through an empty phase to the stage on the same line', () => {
        const failure = deploymentFailure({
            status: 'failed',
            logs: [line({ phase: '', stage: 'deploy' })],
        })
        expect(failure?.stage).toBe('while deploying the container')
    })

    it('returns null for a run that has not failed', () => {
        expect(deploymentFailure({ status: 'success' })).toBeNull()
        expect(deploymentFailure({ status: 'cancelled' })).toBeNull()
    })

    it('matches the retryable statuses the API accepts', () => {
        expect(isDeploymentRetryable('failed')).toBe(true)
        expect(isDeploymentRetryable('cancelled')).toBe(true)
        expect(isDeploymentRetryable('success')).toBe(false)
        expect(isDeploymentRetryable('building')).toBe(false)
    })
})

describe('deployment progress copy', () => {
    it('names the current stage of a first deploy', () => {
        expect(
            deploymentProgressCopy({
                status: 'building',
                logs: [line({ phase: 'building' })],
            })
        ).toBe('Still running — building the image.')
    })

    it('stays silent while in progress with no stage, and when finished', () => {
        expect(deploymentProgressCopy({ status: 'queued' })).toBeNull()
        expect(
            deploymentProgressCopy({
                status: 'success',
                logs: [line({ phase: 'active' })],
            })
        ).toBeNull()
    })
})
