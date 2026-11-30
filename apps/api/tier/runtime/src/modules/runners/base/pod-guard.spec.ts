import { describe, expect, it } from 'vitest'

import { RuntimeInvalid } from '../../../core/runtime.errors'

import { assertSingleContainerRunnerSupportsPod } from './pod-guard'

import type { RuntimeExecutionInput } from '../runtime-runner.interface'

const input = (
    options: NonNullable<RuntimeExecutionInput['runtimeRunnerOptions']>
): RuntimeExecutionInput =>
    ({
        deployment: {
            deploymentId: 'd1',
            serviceId: 's1',
            deploymentContainerName: null,
            deploymentContainerImage: 'redis:7',
            healthCheckUrl: null,
        },
        artifact: {
            containerImage: 'redis:7',
            containerName: null,
            artifactDigest: null,
            artifactSizeBytes: null,
            buildLogsUrl: null,
        },
        healthGateConfig: { maxRetries: 1, retryIntervalMs: 100 },
        runtimeRunnerOptions: options,
    }) as RuntimeExecutionInput

describe('single-container pod guard', () => {
    it('accepts a service with no sidecars and no config files', () => {
        expect(() =>
            assertSingleContainerRunnerSupportsPod(
                input({ runner: 'docker' }),
                'docker'
            )
        ).not.toThrow()
    })

    it.each(['docker', 'swarm'] as const)(
        'refuses sidecars on the %s runner instead of dropping them',
        (runner) => {
            expect(() =>
                assertSingleContainerRunnerSupportsPod(
                    input({
                        runner,
                        sidecars: [
                            {
                                name: 'redis-exporter',
                                image: 'oliver006/redis_exporter:v1',
                            },
                        ],
                    }),
                    runner
                )
            ).toThrowError(RuntimeInvalid)
        }
    )

    it('refuses config files on a single-container runner and names the mount', () => {
        try {
            assertSingleContainerRunnerSupportsPod(
                input({
                    runner: 'dockerfile',
                    configFiles: [
                        {
                            name: 'redis.conf',
                            target: '/etc/redis/redis.conf',
                            content: 'maxmemory 256mb\n',
                        },
                    ],
                }),
                'dockerfile'
            )
            throw new Error('expected a refusal')
        } catch (error) {
            expect(error).toBeInstanceOf(RuntimeInvalid)
            const reason = (error as RuntimeInvalid).reason
            expect(reason).toContain("The 'dockerfile' runner starts a single container")
            expect(reason).toContain('config file mount(s) (redis.conf)')
            expect(reason).toContain("'compose' runner")
            // A file's content is never echoed into the refusal.
            expect(reason).not.toContain('maxmemory')
        }
    })
})
