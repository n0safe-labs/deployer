import { describe, expect, it } from 'vitest'

import { resolveServicePort } from './service-port'

import type { RuntimeExecutionInput } from '../../runtime-runner.interface'

function input(
    overrides: {
        servicePort?: number | null
        probePort?: number | null
        mappingPort?: number | null
        optionPort?: number | null
    } = {}
): Pick<
    RuntimeExecutionInput,
    'healthCheck' | 'deployment' | 'runtimeRunnerOptions'
> {
    return {
        healthCheck: {
            path: '/health',
            port: overrides.probePort ?? null,
            intervalSeconds: 30,
            timeoutSeconds: 10,
            retries: 3,
            method: 'GET',
            scheme: 'http',
            host: '127.0.0.1',
            startPeriodSeconds: 0,
            expectedStatus: null,
            expectedText: null,
            command: null,
        },
        deployment: {
            deploymentId: 'deployment-1',
            serviceId: 'service-1',
            deploymentContainerName: null,
            deploymentContainerImage: null,
            healthCheckUrl: null,
            servicePort: overrides.servicePort ?? null,
            portMappings:
                overrides.mappingPort === undefined ||
                overrides.mappingPort === null
                    ? undefined
                    : [
                          {
                              containerPort: overrides.mappingPort,
                              protocol: 'tcp',
                          },
                      ],
        },
        runtimeRunnerOptions:
            overrides.optionPort === undefined || overrides.optionPort === null
                ? undefined
                : {
                      runner: 'kubernetes',
                      portMappings: [
                          {
                              containerPort: overrides.optionPort,
                              protocol: 'tcp',
                          },
                      ],
                  },
    }
}

describe('resolveServicePort', () => {
    it('prefers the saved service port over a dedicated probe port', () => {
        expect(
            resolveServicePort(input({ servicePort: 8080, probePort: 9090 }))
        ).toBe(8080)
    })

    it('falls back to a port mapping, then the probe port', () => {
        expect(
            resolveServicePort(input({ mappingPort: 3000, probePort: 9090 }))
        ).toBe(3000)
        expect(resolveServicePort(input({ probePort: 9090 }))).toBe(9090)
    })

    it('returns null when nothing declares a port', () => {
        expect(resolveServicePort(input())).toBeNull()
    })
})
