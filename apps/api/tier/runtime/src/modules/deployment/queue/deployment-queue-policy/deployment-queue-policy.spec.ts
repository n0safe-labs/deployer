import { describe, expect, it } from 'vitest'

import { BadRequestError, TimeoutError } from '@n0safe-labs/errors'

import type { DeploymentRetryPolicy } from '@deployer/contracts-entities'

import { RuntimeInvalid } from '../../../../core/runtime.errors'
import { deploymentTimeout } from '../../deployment-timeout.error'

import {
    classifyDeploymentFailure,
    deployTimeoutMsFromContext,
    deploymentErrorCode,
    deploymentRetryPolicyFor,
    DEFAULT_DEPLOY_TIMEOUT_MS,
    resolveDeployTimeoutMs,
    retryDelayMs,
} from './deployment-queue-policy'

const deployPolicy: DeploymentRetryPolicy = deploymentRetryPolicyFor('deploy')

describe('deployment queue policy (DEPLOY-020/021)', () => {
    describe('classification', () => {
        it('reads the code of an AppError, a domain error and a system error alike', () => {
            expect(
                deploymentErrorCode(
                    new BadRequestError(
                        'Builder image missing required build label'
                    )
                )
            ).toBe('BAD_REQUEST')
            expect(
                deploymentErrorCode({ code: 'EAI_AGAIN', message: 'dns' })
            ).toBe('EAI_AGAIN')
            // A runtime domain error carries its `kind`, not an `AppError` code.
            expect(
                deploymentErrorCode(
                    new RuntimeInvalid({
                        reason: 'no Dockerfile in the checkout',
                    })
                )
            ).toBe('VALIDATION_ERROR')
            expect(
                deploymentErrorCode(
                    deploymentTimeout({
                        phase: 'build',
                        deploymentId: 'd-1',
                        timeoutMs: 1_000,
                    })
                )
            ).toBe('TIMEOUT')
        })

        it('does not retry a deterministic failure (missing Dockerfile fails once)', () => {
            // A missing Dockerfile is a validation failure: the same plan fails identically forever,
            // whether it arrives as a Nest-style error or as the runtime's own domain error.
            expect(
                classifyDeploymentFailure(
                    new BadRequestError('no artifact produced: no Dockerfile'),
                    deployPolicy
                )
            ).toEqual({ code: 'BAD_REQUEST', retryable: false })
            expect(
                classifyDeploymentFailure(
                    new RuntimeInvalid({
                        reason: 'no Dockerfile in the checkout',
                    }),
                    deployPolicy
                )
            ).toEqual({ code: 'VALIDATION_ERROR', retryable: false })
        })

        it('retries an infrastructure failure with the policy code list (network blip)', () => {
            expect(
                classifyDeploymentFailure(
                    { code: 'ECONNRESET', message: 'socket hang up' },
                    deployPolicy
                )
            ).toEqual({ code: 'ECONNRESET', retryable: true })
            expect(
                classifyDeploymentFailure(
                    new TimeoutError('build', 1_000),
                    deployPolicy
                )
            ).toEqual({ code: 'TIMEOUT', retryable: true })
        })

        it('lets the policy declare a code retryable or permanent', () => {
            const policy: DeploymentRetryPolicy = {
                ...deployPolicy,
                retryableErrorCodes: ['BUILDKIT_FLAKE'],
                nonRetryableErrorCodes: ['ECONNRESET'],
            }
            expect(
                classifyDeploymentFailure({ code: 'BUILDKIT_FLAKE' }, policy)
                    .retryable
            ).toBe(true)
            expect(
                classifyDeploymentFailure({ code: 'ECONNRESET' }, policy)
                    .retryable
            ).toBe(false)
        })

        it('keeps an uncoded failure retryable (a build tool dying without a code is usually a flake)', () => {
            expect(classifyDeploymentFailure(new Error('boom'))).toEqual({
                code: null,
                retryable: true,
            })
        })

        it('selects the deploy policy for a job type it knows and the default otherwise', () => {
            expect(deploymentRetryPolicyFor('deploy').id).toBe('deploy-default')
            expect(deploymentRetryPolicyFor('retry').id).toBe('deploy-default')
            expect(deploymentRetryPolicyFor('rollback').id).toBe(
                'deploy-default'
            )
            // A policy that names no job type (the health monitor) must never answer an unknown one.
            expect(deploymentRetryPolicyFor(undefined).id).toBe(
                'deploy-default'
            )
            expect(deploymentRetryPolicyFor('cleanup').id).toBe(
                'deploy-default'
            )
        })
    })

    describe('backoff', () => {
        it('grows exponentially and stops at maxBackoffMs', () => {
            const delays = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((attempt) =>
                retryDelayMs(deployPolicy, attempt, () => 0.5)
            )
            expect(delays.slice(0, 6)).toEqual([
                1_000, 2_000, 4_000, 8_000, 16_000, 32_000,
            ])
            // 64 s would exceed the cap; every later attempt sits at 60 s.
            expect(delays.slice(6)).toEqual([60_000, 60_000, 60_000])
        })

        it('applies the jitter ratio symmetrically and never passes the cap', () => {
            const low = retryDelayMs(deployPolicy, 3, () => 0)
            const high = retryDelayMs(deployPolicy, 3, () => 1)
            expect(low).toBe(3_200)
            expect(high).toBe(4_800)
        })

        it('supports the linear and fixed strategies', () => {
            const linear: DeploymentRetryPolicy = {
                ...deployPolicy,
                strategy: 'linear',
                initialBackoffMs: 2_000,
                jitterRatio: 0,
            }
            const fixed: DeploymentRetryPolicy = {
                ...deployPolicy,
                strategy: 'fixed',
                initialBackoffMs: 500,
                jitterRatio: 0,
            }
            expect(retryDelayMs(linear, 3)).toBe(6_000)
            expect(retryDelayMs(fixed, 9)).toBe(500)
        })
    })

    describe('timeouts', () => {
        it('reads the saved deploymentTimeout (seconds) as the deploy budget', () => {
            expect(resolveDeployTimeoutMs({ deploymentTimeout: 120 })).toBe(
                120_000
            )
        })

        it('falls back to the project default when the row carries no setting', () => {
            expect(resolveDeployTimeoutMs(null)).toBe(DEFAULT_DEPLOY_TIMEOUT_MS)
            expect(DEFAULT_DEPLOY_TIMEOUT_MS).toBe(10 * 60_000)
        })

        it('bounds a queued job with the payload the trigger wrote', () => {
            expect(
                deployTimeoutMsFromContext({ timeouts: { deployMs: 2_000 } })
            ).toBe(2_000)
        })

        it('gives a job queued before timeouts existed the default', () => {
            expect(deployTimeoutMsFromContext({})).toBe(
                DEFAULT_DEPLOY_TIMEOUT_MS
            )
        })
    })
})
