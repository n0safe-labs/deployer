import { describe, expect, it } from 'vitest'

import {
    deploymentPhaseSchema,
    deploymentStatusSchema,
    environmentStatusSchema,
    incidentStatusSchema,
    operationsDeploymentStatusSchema,
    previewDeploymentStatusSchema,
    rollbackStatusSchema,
    serviceHealthStateSchema,
    serviceLifecycleSchema,
    variableResolutionStatusSchema,
    verificationStatusSchema,
} from '@deployer/contracts-common'
import { deploymentConnectivityStatusSchema } from '@deployer/contracts-entities/entities/deployment/base.schema'
import { deploymentExecutionStateSchema } from '@deployer/contracts-entities/entities/deployment/execution.schema'
import { deploymentQueueJobStatusSchema } from '@deployer/contracts-entities/entities/deployment/queue.schema'
import {
    dockerContainerHealthSchema,
    dockerContainerStatusSchema,
} from '@deployer/contracts-entities/entities/docker/common.schema'
import { dockerContainerProcessStateSchema } from '@deployer/contracts-entities/entities/docker/containers/processes.schema'
import { dockerRegistryStatusSchema } from '@deployer/contracts-entities/entities/docker/registries/base.schema'
import {
    dockerFleetServerStatusSchema,
    dockerOperationProgressStatusSchema,
    dockerRuntimeActivityStatusSchema,
} from '@deployer/contracts-entities/entities/docker/runtime.schema'
import { dockerImageScannerStatusSchema } from '@deployer/contracts-entities/entities/docker/security/scanning/images/scan.schema'
import { dockerStackStatusSchema } from '@deployer/contracts-entities/entities/docker/stacks/base.schema'
import {
    dockerStackActivityStatusSchema,
    dockerStackGitWebhookStatusSchema,
} from '@deployer/contracts-entities/entities/docker/stacks/details.schema'
import { edgeHealthSchema } from '@deployer/contracts-entities/entities/ingress/edge-providers.schema'
import {
    meshLinkStateSchema,
    meshNodeLifecycleStateSchema,
} from '@deployer/contracts-entities/entities/mesh/topology.schema'
import {
    setupStateSchema,
    setupStepStatusSchema,
} from '@deployer/contracts-entities/entities/setup/index'
import {
    setupStateSchema as setupStateSchemaV2,
    setupStepStatusSchema as setupStepStatusSchemaV2,
} from '@deployer/contracts-entities/entities/setup/state.schema'
import { clusterMembershipStateSchema } from '@deployer/contracts-entities/entities/swarm/cluster.schema'
import { templateStatusSchema } from '@deployer/contracts-entities/entities/template/vocabulary.schema'
import { fleetAdmissionRequestStatusSchema } from '@deployer/fleet-contracts'
import {
    accessRequestStatusSchema,
    invitationStatusSchema,
} from '@deployer/identity-contracts'

import {
    lookupStatus,
    MAPPED_VALUE_COUNT,
    STATUS_VOCABULARY,
    type StatusModel,
    type StatusTone,
} from './vocabulary'

/** Every contract enum this primitive renders. Same-named setup enums appear twice on purpose. */
const CONTRACT_ENUMS: readonly (readonly [StatusModel, { options: readonly string[] }])[] = [
    ['deployment', deploymentStatusSchema],
    ['deploymentPhase', deploymentPhaseSchema],
    ['rollback', rollbackStatusSchema],
    ['queueJob', deploymentQueueJobStatusSchema],
    ['execution', deploymentExecutionStateSchema],
    ['preview', previewDeploymentStatusSchema],
    ['connectivity', deploymentConnectivityStatusSchema],
    ['runOutcome', operationsDeploymentStatusSchema],
    ['container', dockerContainerStatusSchema],
    ['containerHealth', dockerContainerHealthSchema],
    ['containerProcess', dockerContainerProcessStateSchema],
    ['stack', dockerStackStatusSchema],
    ['stackActivity', dockerStackActivityStatusSchema],
    ['stackWebhook', dockerStackGitWebhookStatusSchema],
    ['registry', dockerRegistryStatusSchema],
    ['fleetServer', dockerFleetServerStatusSchema],
    ['operationProgress', dockerOperationProgressStatusSchema],
    ['runtimeActivity', dockerRuntimeActivityStatusSchema],
    ['imageScan', dockerImageScannerStatusSchema],
    ['edge', edgeHealthSchema],
    ['clusterMembership', clusterMembershipStateSchema],
    ['meshNode', meshNodeLifecycleStateSchema],
    ['meshLink', meshLinkStateSchema],
    ['serviceLifecycle', serviceLifecycleSchema],
    ['serviceHealth', serviceHealthStateSchema],
    ['environment', environmentStatusSchema],
    ['incident', incidentStatusSchema],
    ['approval', accessRequestStatusSchema],
    ['invitation', invitationStatusSchema],
    ['admission', fleetAdmissionRequestStatusSchema],
    ['setupState', setupStateSchema],
    ['setupState', setupStateSchemaV2],
    ['setupStep', setupStepStatusSchema],
    ['setupStep', setupStepStatusSchemaV2],
    ['template', templateStatusSchema],
    ['verification', verificationStatusSchema],
    ['variableResolution', variableResolutionStatusSchema],
]

const TONES: readonly StatusTone[] = ['ok', 'warn', 'err', 'busy', 'idle']

describe('status vocabulary', () => {
    it('maps every contract value', () => {
        for (const [model, schema] of CONTRACT_ENUMS) {
            expect(schema.options.length).toBeGreaterThan(0)
            for (const value of schema.options) {
                const resolved = lookupStatus(model, value)
                expect(resolved.unmapped, `${model}.${value}`).toBe(false)
                expect(resolved.word.trim(), `${model}.${value}`).not.toBe('')
                // A real contract value must never fall through to "Unknown".
                if (value !== 'unknown') {
                    expect(
                        resolved.word.toLowerCase(),
                        `${model}.${value}`
                    ).not.toBe('unknown')
                }
            }
        }
    })

    it('keeps every tone inside the five status tokens', () => {
        for (const [model, table] of Object.entries(STATUS_VOCABULARY)) {
            for (const [value, entry] of Object.entries(table)) {
                expect(TONES, `${model}.${value}`).toContain(entry.tone)
            }
        }
    })

    it('pins the mapped value count', () => {
        // Guards accidental deletions: 36 contract enums + 4 web-derived models.
        expect(MAPPED_VALUE_COUNT).toBe(193)
    })

    it('renders an unmapped value raw, idle, and marked', () => {
        expect(lookupStatus('deployment', 'skipped')).toEqual({
            word: 'skipped',
            tone: 'idle',
            unmapped: true,
        })
    })

    it('gives cancelled the idle tone and failed the error tone', () => {
        expect(lookupStatus('deployment', 'cancelled')).toMatchObject({
            word: 'Cancelled',
            tone: 'idle',
        })
        expect(lookupStatus('deployment', 'failed')).toMatchObject({
            word: 'Failed',
            tone: 'err',
        })
    })

    it('separates pause from drain, and paused from inactive', () => {
        const paused = lookupStatus('nodeScheduling', 'paused').word
        const drained = lookupStatus('nodeScheduling', 'drained').word
        expect(paused).not.toBe(drained)

        const envPaused = lookupStatus('environment', 'paused').word
        const envInactive = lookupStatus('environment', 'inactive').word
        expect(envPaused).not.toBe(envInactive)
    })

    it('pins the web-derived unions (no contract enum exists)', () => {
        expect(Object.keys(STATUS_VOCABULARY.nodePresence)).toEqual([
            'this-node',
            'online',
            'stale',
            'offline',
        ])
        expect(Object.keys(STATUS_VOCABULARY.nodeScheduling)).toEqual([
            'schedulable',
            'paused',
            'drained',
        ])
        expect(Object.keys(STATUS_VOCABULARY.lane)).toEqual([
            'enabled',
            'paused',
            'disabled',
        ])
        expect(Object.keys(STATUS_VOCABULARY.provider)).toEqual([
            'connected',
            'configured',
            'degraded',
            'error',
            'inactive',
            'unknown',
        ])
        expect(Object.keys(STATUS_VOCABULARY.imagePull)).toEqual([
            'idle',
            'queued',
            'pulling',
            'complete',
            'error',
        ])
    })
})
