import { describe, expect, it } from 'vitest'

import { runSyncUnwrapped } from '@n0safe-labs/effect-core'

import { ConfigurationDefinitionService } from '@deployer/shared/core/modules/configuration/services/configuration-definition.service'
import { ConfigurationResolverService } from '@deployer/shared/core/modules/configuration/services/configuration-resolver/configuration-resolver.service'
import { RuntimeConfigurationAccessorService } from '@deployer/shared/core/modules/configuration/services/runtime-configuration-accessor/runtime-configuration-accessor.service'

import { runtimeConfigurationStoragePolicyResolver } from './runtime-configuration-storage-policy-resolver.service'
import { serviceCustomDataStoragePolicyResolver } from './service-custom-data-storage-policy-resolver.service'
import { serviceTopLevelStoragePolicyResolver } from './service-top-level-storage-policy-resolver.service'
import {
    StoragePolicyResolverRegistry,
    type StoragePolicyResolverRegistryShape,
} from './storage-policy-resolver-registry.service'

import type { DeploymentStoragePolicyResolver } from '../base/storage-policy-resolver.interface'

/** The registry answers Effects; the cases below read better calling it synchronously. */
const synchronous = (registry: StoragePolicyResolverRegistryShape) => ({
    resolveServiceStorageConfig: (
        ...args: Parameters<
            StoragePolicyResolverRegistryShape['resolveServiceStorageConfig']
        >
    ) => runSyncUnwrapped(registry.resolveServiceStorageConfig(...args)),
})

describe('StoragePolicyResolverRegistry', () => {
    const accessor = new RuntimeConfigurationAccessorService.live(
        new ConfigurationResolverService.live(
            new ConfigurationDefinitionService.live()
        )
    )

    const buildInput = (metadata: Record<string, unknown> | null) => ({
        serviceId: 'service-1',
        serviceMetadata: metadata,
        source: {
            sourceType: 'upload' as const,
            uploadId: 'upload-1',
        },
        runtimeConfiguration: runSyncUnwrapped(
            accessor.resolveForDeployment({
                serviceId: 'service-1',
                projectId: 'project-1',
                environment: 'production',
                sourceType: 'upload',
                serviceRecord: {
                    providerId: 'upload',
                    builderId: 'dockerfile',
                    customDomains: null,
                    environmentVariables: null,
                    resourceLimits: null,
                    deploymentStateMachine: null,
                },
            })
        ),
    })

    it('should resolve policy from the highest priority resolver', () => {
        const highestPriorityResolver: DeploymentStoragePolicyResolver = {
            name: 'highest',
            priority: 999,
            resolve: () => ({
                type: 's3',
                autoRedeployOnUpdate: true,
                s3: {
                    bucket: 'bucket-high',
                },
            }),
        }
        const fallbackResolver: DeploymentStoragePolicyResolver = {
            name: 'fallback',
            priority: 10,
            resolve: () => ({
                type: 'local',
            }),
        }

        const registry = synchronous(
            new StoragePolicyResolverRegistry.live([
                fallbackResolver,
                highestPriorityResolver,
            ])
        )

        const policy = registry.resolveServiceStorageConfig(buildInput({}))
        expect(policy).toMatchObject({
            type: 's3',
            autoRedeployOnUpdate: true,
            s3: {
                bucket: 'bucket-high',
            },
        })
    })

    it('should resolve policy from metadata.customData.storage before top-level metadata.storage', () => {
        const registry = synchronous(
            new StoragePolicyResolverRegistry.live([
                runtimeConfigurationStoragePolicyResolver,
                serviceTopLevelStoragePolicyResolver,
                serviceCustomDataStoragePolicyResolver,
            ])
        )

        const policy = registry.resolveServiceStorageConfig(
            buildInput({
                storage: {
                    type: 'local',
                    autoRedeployOnUpdate: false,
                },
                customData: {
                    storage: {
                        type: 'local',
                        autoRedeployOnUpdate: true,
                        mountPath: '/workspace/custom-data',
                    },
                },
            })
        )

        expect(policy).toMatchObject({
            type: 'local',
            autoRedeployOnUpdate: true,
            mountPath: '/workspace/custom-data',
        })
    })

    it('should prioritize first-class runtime configuration storage over metadata conventions', () => {
        const registry = synchronous(
            new StoragePolicyResolverRegistry.live([
                runtimeConfigurationStoragePolicyResolver,
                serviceTopLevelStoragePolicyResolver,
                serviceCustomDataStoragePolicyResolver,
            ])
        )

        const policy = registry.resolveServiceStorageConfig(
            (() => {
                const input = buildInput({
                    customData: {
                        storage: {
                            type: 'local',
                            autoRedeployOnUpdate: false,
                            mountPath: '/workspace/metadata',
                        },
                    },
                })

                return {
                    ...input,
                    runtimeConfiguration: {
                        ...input.runtimeConfiguration,
                        service: {
                            ...input.runtimeConfiguration.service,
                            storage: {
                                type: 'local',
                                autoRedeployOnUpdate: true,
                                mountPath: '/workspace/runtime-config',
                            },
                        },
                    },
                }
            })()
        )

        expect(policy).toMatchObject({
            type: 'local',
            autoRedeployOnUpdate: true,
            mountPath: '/workspace/runtime-config',
        })
    })
})
