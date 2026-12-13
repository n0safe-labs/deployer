import { describe, expect, it } from 'vitest'

import {
    DEFAULT_GLOBAL_CONCURRENCY,
    DEFAULT_PROJECT_CONCURRENCY,
    LIVE_PROJECT_JOB_TYPES,
    projectConcurrencyConflict,
    resolveGlobalConcurrency,
    resolveProjectConcurrencyLimit,
} from './deployment-queue-concurrency'

describe('deployment queue concurrency', () => {
    describe('resolveProjectConcurrencyLimit', () => {
        it('defaults to three when neither the project nor the environment sets a limit', () => {
            expect(resolveProjectConcurrencyLimit(undefined, {})).toBe(
                DEFAULT_PROJECT_CONCURRENCY
            )
            expect(DEFAULT_PROJECT_CONCURRENCY).toBe(3)
        })

        it('reads the environment override when the project has no setting', () => {
            expect(
                resolveProjectConcurrencyLimit(undefined, {
                    DEPLOYMENT_PROJECT_CONCURRENCY: '5',
                })
            ).toBe(5)
        })

        it('prefers the saved project setting over the environment override', () => {
            expect(
                resolveProjectConcurrencyLimit(
                    { maxConcurrentDeployments: 4 },
                    { DEPLOYMENT_PROJECT_CONCURRENCY: '9' }
                )
            ).toBe(4)
        })

        it('accepts the setting at both ends of the range', () => {
            expect(
                resolveProjectConcurrencyLimit(
                    { maxConcurrentDeployments: 1 },
                    {}
                )
            ).toBe(1)
            expect(
                resolveProjectConcurrencyLimit(
                    { maxConcurrentDeployments: 50 },
                    {}
                )
            ).toBe(50)
        })

        it('ignores a setting that is missing, malformed or out of range', () => {
            for (const settings of [
                undefined,
                null,
                {},
                { maxConcurrentDeployments: 0 },
                { maxConcurrentDeployments: 51 },
                { maxConcurrentDeployments: 2.5 },
                { maxConcurrentDeployments: '4' },
                'not-an-object',
            ]) {
                expect(resolveProjectConcurrencyLimit(settings, {})).toBe(
                    DEFAULT_PROJECT_CONCURRENCY
                )
            }
        })

        it('ignores an environment value that is not a positive integer', () => {
            for (const value of ['0', '-2', '2.5', 'abc', '', '   ']) {
                expect(
                    resolveProjectConcurrencyLimit(undefined, {
                        DEPLOYMENT_PROJECT_CONCURRENCY: value,
                    })
                ).toBe(DEFAULT_PROJECT_CONCURRENCY)
            }
        })
    })

    describe('resolveGlobalConcurrency', () => {
        it('defaults to two execution slots', () => {
            expect(resolveGlobalConcurrency({})).toBe(
                DEFAULT_GLOBAL_CONCURRENCY
            )
            expect(DEFAULT_GLOBAL_CONCURRENCY).toBe(2)
        })

        it('reads the environment override', () => {
            expect(
                resolveGlobalConcurrency({
                    DEPLOYMENT_WORKER_CONCURRENCY: '4',
                })
            ).toBe(4)
        })

        it('ignores an invalid override', () => {
            expect(
                resolveGlobalConcurrency({
                    DEPLOYMENT_WORKER_CONCURRENCY: '0',
                })
            ).toBe(DEFAULT_GLOBAL_CONCURRENCY)
            expect(
                resolveGlobalConcurrency({
                    DEPLOYMENT_WORKER_CONCURRENCY: 'many',
                })
            ).toBe(DEFAULT_GLOBAL_CONCURRENCY)
        })
    })

    describe('projectConcurrencyConflict', () => {
        it('names the project, the limit and both counts', () => {
            expect(
                projectConcurrencyConflict(
                    '11111111-1111-4111-8111-111111111111',
                    3,
                    { running: 2, queued: 1 }
                )
            ).toBe(
                'Project 11111111-1111-4111-8111-111111111111 has reached its deployment concurrency limit of 3 (2 running, 1 queued). Wait for a deployment to finish before starting another.'
            )
        })
    })

    describe('LIVE_PROJECT_JOB_TYPES', () => {
        it('gates user deployments and leaves housekeeping jobs alone', () => {
            expect([...LIVE_PROJECT_JOB_TYPES]).toEqual([
                'deploy',
                'rollback',
                'retry',
            ])
            expect(LIVE_PROJECT_JOB_TYPES).not.toContain('cleanup')
            expect(LIVE_PROJECT_JOB_TYPES).not.toContain('reconcile')
        })
    })
})
