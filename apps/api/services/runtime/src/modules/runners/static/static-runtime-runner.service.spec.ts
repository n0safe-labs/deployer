import { describe, expect, it } from 'vitest'

import { RuntimeInvalid } from '../../../core/runtime.errors'
import { prepareStaticSiteExecutionInput } from './static-runtime-runner.service'

import type { RuntimeExecutionInput } from '../runtime-runner.interface'

const baseInput = (overrides: Partial<RuntimeExecutionInput> = {}) =>
    ({
        deployment: {
            deploymentId: 'dep-1',
            serviceId: 'svc-1',
            deploymentContainerName: null,
            deploymentContainerImage: 'nginx:1.27-alpine',
            healthCheckUrl: null,
        },
        artifact: {
            containerImage: 'deployer/svc-1:dep-1-static',
            containerName: null,
            artifactDigest: null,
            artifactSizeBytes: null,
            buildLogsUrl: null,
        },
        healthGateConfig: { maxRetries: 3, retryIntervalMs: 1000 },
        runtimeRunnerOptions: { runner: 'static' },
        ...overrides,
    }) as RuntimeExecutionInput

describe('static runner preparation', () => {
    it('keeps the built image and labels the container as static', () => {
        const prepared = prepareStaticSiteExecutionInput(baseInput())

        expect(prepared.artifact.containerImage).toBe(
            'deployer/svc-1:dep-1-static'
        )
        expect(prepared.deployment.deploymentContainerName).toBe(
            'svc-1-static-runtime'
        )
        expect(prepared.executorOptions?.labels).toMatchObject({
            'deployer.runner.type': 'static',
        })
    })

    it('records the configured SPA index document', () => {
        const prepared = prepareStaticSiteExecutionInput(
            baseInput({
                runtimeRunnerOptions: {
                    runner: 'static',
                    staticSite: { indexFile: 'app.html' },
                },
            })
        )
        expect(prepared.executorOptions?.labels).toMatchObject({
            'deployer.runner.static_index': 'app.html',
        })
    })

    it('refuses to run without a built image', () => {
        expect(() =>
            prepareStaticSiteExecutionInput(
                baseInput({
                    artifact: {
                        containerImage: null,
                        containerName: null,
                        artifactDigest: null,
                        artifactSizeBytes: null,
                        buildLogsUrl: null,
                    },
                    deployment: {
                        ...baseInput().deployment,
                        deploymentContainerImage: null,
                    },
                })
            )
        ).toThrow(RuntimeInvalid)
    })
})
