import { describe, expect, it } from 'vitest'

import type { EnvService } from '@deployer/shared/config/env/env.module'

import { RuntimeInvalid } from '../../../core/runtime.errors'

import {
    isRuntimeDoorMountTarget,
    isTrustedWorkloadTokenFileMount,
    resolveWorkloadRuntimeProvisioning,
    WORKLOAD_TOKEN_MOUNT_DIR,
    workloadRuntimeEnvEntries,
    workloadRuntimeEnvironment,
    workloadTokenFileDeliveryViolation,
    workloadTokenMountSource,
} from './workload-runtime.guard'

function envOf(values: Record<string, string | undefined>): EnvService {
    return {
        get: (key: string) => values[key],
    } as unknown as EnvService
}

describe('workload runtime door provisioning', () => {
    it('is enabled by default with the default runtime socket and volume', () => {
        const provisioning = resolveWorkloadRuntimeProvisioning(envOf({}))
        expect(provisioning).toMatchObject({
            enabled: true,
            socketPath: '/run/deployer-runtime/runtime.sock',
            volumeName: 'deployer-node-runtime',
        })
        expect(
            workloadRuntimeEnvironment(provisioning, {
                NODE_ENV: 'production',
                DEPLOYER_RUNTIME_SOCKET: '/run/deployer-runtime/runtime.sock',
            })
        ).toEqual({
            NODE_ENV: 'production',
            DEPLOYER_RUNTIME_SOCKET: '/run/deployer-runtime/runtime.sock',
        })
    })

    it('is disabled only by an explicit false/0 and filters runtime env', () => {
        for (const value of ['false', '0']) {
            const provisioning = resolveWorkloadRuntimeProvisioning(
                envOf({ NODE_AGENT_RUNTIME_ENABLED: value })
            )
            expect(provisioning).toEqual({ enabled: false })
            expect(
                workloadRuntimeEnvironment(provisioning, {
                    NODE_ENV: 'production',
                    DEPLOYER_RUNTIME_TOKEN: 'secret',
                    DEPLOYER_RUNTIME_SOCKET:
                        '/run/deployer-runtime/runtime.sock',
                    DEPLOYER_PLATFORM: 'x',
                })
            ).toEqual({ NODE_ENV: 'production' })
            expect(
                workloadRuntimeEnvEntries(provisioning, [
                    'NODE_ENV=production',
                    'DEPLOYER_RUNTIME_TOKEN=secret',
                    'DEPLOYER_RUNTIME_SOCKET=/run/deployer-runtime/runtime.sock',
                ])
            ).toEqual(['NODE_ENV=production'])
        }
    })

    it('enables with non-root 1001:1001 ownership and token path defaults', () => {
        const provisioning = resolveWorkloadRuntimeProvisioning(
            envOf({
                NODE_AGENT_RUNTIME_ENABLED: 'true',
                NODE_AGENT_RUNTIME_SOCKET: '/run/deployer-runtime/runtime.sock',
                NODE_AGENT_RUNTIME_VOLUME: 'deployer-node-runtime',
            })
        )
        expect(provisioning).toEqual({
            enabled: true,
            socketPath: '/run/deployer-runtime/runtime.sock',
            volumeName: 'deployer-node-runtime',
            socketUid: 1001,
            socketGid: 1001,
            socketMode: 0o660,
            tokenPath: '/run/deployer-runtime-token/token',
            tokenMode: 0o400,
        })
        expect(
            workloadRuntimeEnvironment(provisioning, {
                DEPLOYER_RUNTIME_TOKEN: 'minted',
                DEPLOYER_RUNTIME_SOCKET: '/run/deployer-runtime/runtime.sock',
            })
        ).toEqual({
            DEPLOYER_RUNTIME_TOKEN: 'minted',
            DEPLOYER_RUNTIME_SOCKET: '/run/deployer-runtime/runtime.sock',
        })
    })

    it('recognises only the exact trusted token-directory bind mount', () => {
        const env = envOf({
            DEPLOYER_RUNTIME_TOKEN_DIR: '/var/lib/deployer/runtime-tokens',
        })
        const context = {
            deploymentId: 'deployment-1',
            serviceId: 'service-1',
            env,
        }
        const source = workloadTokenMountSource(context)
        expect(source).toBe(
            '/var/lib/deployer/runtime-tokens/deployment-1/service-1'
        )
        const trusted = {
            type: 'bind',
            source,
            target: WORKLOAD_TOKEN_MOUNT_DIR,
            readOnly: true,
        }
        expect(isTrustedWorkloadTokenFileMount(trusted, context)).toBe(true)
        expect(
            isTrustedWorkloadTokenFileMount(
                { ...trusted, readOnly: false },
                context
            )
        ).toBe(false)
        expect(
            isTrustedWorkloadTokenFileMount(
                {
                    ...trusted,
                    source: '/var/lib/deployer/runtime-tokens/other-deployment/service-1',
                },
                context
            )
        ).toBe(false)
        expect(
            isTrustedWorkloadTokenFileMount(
                { ...trusted, target: '/run/deployer-runtime' },
                context
            )
        ).toBe(false)
        expect(
            isTrustedWorkloadTokenFileMount(
                { ...trusted, source: `${source}/../other` },
                context
            )
        ).toBe(false)
        expect(isRuntimeDoorMountTarget('/run/deployer-runtime')).toBe(true)
        expect(isRuntimeDoorMountTarget('/run/deployer-runtime/token')).toBe(
            true
        )
        expect(
            isRuntimeDoorMountTarget(`${WORKLOAD_TOKEN_MOUNT_DIR}/token`)
        ).toBe(true)
        expect(isRuntimeDoorMountTarget('/run/deployer-runtimex')).toBe(false)
    })

    it('refuses token-file env delivery without a trusted token mount when enabled', () => {
        const provisioning = resolveWorkloadRuntimeProvisioning(
            envOf({ NODE_AGENT_RUNTIME_ENABLED: 'true' })
        )
        expect(
            workloadTokenFileDeliveryViolation({
                provisioning,
                environmentVariables: {
                    DEPLOYER_RUNTIME_TOKEN_FILE:
                        '/run/deployer-runtime-token/token',
                },
                tokenMount: null,
                deploymentId: 'deployment-1',
                serviceId: 'service-1',
            })
        ).toMatchObject({ code: 'FAILED_PRECONDITION' })
        expect(
            workloadTokenFileDeliveryViolation({
                provisioning,
                environmentVariables: {
                    DEPLOYER_RUNTIME_TOKEN_FILE:
                        '/run/deployer-runtime-token/token',
                },
                tokenMount: {
                    type: 'bind',
                    source: '/var/lib/deployer/runtime-tokens/d/s',
                    target: WORKLOAD_TOKEN_MOUNT_DIR,
                    readOnly: true,
                },
                deploymentId: 'deployment-1',
                serviceId: 'service-1',
            })
        ).toBeNull()
    })

    it('refuses partial, root or invalid ownership and tightens socket/token paths', () => {
        for (const env of [
            {
                NODE_AGENT_RUNTIME_ENABLED: 'true',
                NODE_AGENT_SOCKET_UID: '1000',
            },
            {
                NODE_AGENT_RUNTIME_ENABLED: 'true',
                NODE_AGENT_SOCKET_UID: '0',
                NODE_AGENT_SOCKET_GID: '0',
            },
            {
                NODE_AGENT_RUNTIME_ENABLED: 'true',
                NODE_AGENT_SOCKET_UID: '1000',
                NODE_AGENT_SOCKET_GID: '1000',
                NODE_AGENT_RUNTIME_TOKEN_PATH: '/etc/passwd',
            },
            {
                NODE_AGENT_RUNTIME_ENABLED: 'true',
                NODE_AGENT_RUNTIME_TOKEN_PATH: '/run/deployer-runtime/token',
            },
            {
                NODE_AGENT_RUNTIME_ENABLED: 'true',
                NODE_AGENT_RUNTIME_SOCKET: '/run/deployer-node/agent.sock',
            },
        ]) {
            expect(() =>
                resolveWorkloadRuntimeProvisioning(envOf(env))
            ).toThrow(RuntimeInvalid)
        }
    })
})
