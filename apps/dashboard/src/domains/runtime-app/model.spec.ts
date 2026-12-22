import { describe, expect, it } from 'vitest'

import type { RuntimeAppPolicy } from '@deployer/bff-contracts/modules/runtime-app'

import {
    RUNTIME_FEATURE_OPTIONS,
    RUNTIME_POLICY_SCOPE_KIND_OPTIONS,
    RUNTIME_SCOPE_LABELS,
    RUNTIME_SCOPE_OPTIONS,
    createPolicyDraftDefaults,
    policyDraftFromPolicy,
    policySummary,
    scopeLabel,
    toggleListValue,
    validatePolicyDraft,
} from './model'

const ORG = '00000000-0000-4000-8000-000000000001'
const PROJECT_ID = '11111111-1111-4111-8111-111111111111'
const DEPLOYMENT_ID = '22222222-2222-4222-8222-222222222222'

const policy: RuntimeAppPolicy = {
    id: '33333333-3333-4333-8333-333333333333',
    organizationId: ORG,
    scopeKind: 'project',
    scopeRef: PROJECT_ID,
    projectId: PROJECT_ID,
    deploymentId: null,
    allowedFeatures: ['identity', 'logs'],
    deniedProcedures: ['logs.stream'],
    allowedScopes: ['identity', 'logs.read'],
    revision: 3,
    updatedBy: 'user-1',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-02T00:00:00.000Z',
}

describe('runtime policy options', () => {
    it('labels the three scope kinds and every contract feature and scope', () => {
        expect(RUNTIME_POLICY_SCOPE_KIND_OPTIONS.map((o) => o.label)).toEqual([
            'Organization',
            'Project',
            'Deployment',
        ])
        expect(RUNTIME_FEATURE_OPTIONS.map((o) => o.value)).toEqual([
            'identity',
            'discovery',
            'config',
            'flags',
            'logs',
            'metrics',
            'health',
            'processes',
            'jobs',
            'schedules',
            'events',
            'storage',
            'usage',
            'database',
            'secrets',
            'auth',
            'access_log',
            'gateway',
            'network',
            'webhooks',
            'cdn',
            'sidecars',
        ])
        expect(RUNTIME_SCOPE_OPTIONS.map((o) => o.value)).toEqual([
            'identity',
            'discovery',
            'config.read',
            'flags.read',
            'logs.read',
            'logs.write',
            'metrics.read',
            'metrics.write',
            'usage.read',
            'health.read',
            'health.report',
            'storage.read',
            'storage.write',
            'database.read',
            'database.write',
            'secrets.metadata',
            'secrets.read',
            'secrets.write',
            'secrets.rotate',
            'processes.read',
            'processes.write',
            'processes.exec',
            'jobs.read',
            'jobs.write',
            'schedules.read',
            'schedules.manage',
            'events.read',
            'events.publish',
            'auth.peer',
            'auth.verify',
            'access_log.read',
            'gateway.exchange',
            'gateway.read',
            'gateway.revoke',
            'network.read',
            'network.manage',
            'webhooks.read',
            'webhooks.manage',
            'cdn.read',
            'cdn.write',
            'sidecars.read',
            'sidecars.manage',
        ])
        expect(RUNTIME_SCOPE_LABELS['logs.read']).toBe('Logs read')
        expect(RUNTIME_SCOPE_LABELS['metrics.write']).toBe('Metrics write')
        expect(
            RUNTIME_FEATURE_OPTIONS.find((o) => o.value === 'database')
        ).toMatchObject({ label: 'Databases' })
        expect(
            RUNTIME_FEATURE_OPTIONS.find((o) => o.value === 'secrets')
        ).toMatchObject({ label: 'Secrets' })
        expect(RUNTIME_SCOPE_LABELS['secrets.rotate']).toBe('Secrets rotate')
        expect(RUNTIME_SCOPE_LABELS['access_log.read']).toBe('Access log read')
        expect(
            RUNTIME_FEATURE_OPTIONS.find((o) => o.value === 'auth')
        ).toMatchObject({ label: 'Auth' })
        expect(
            RUNTIME_FEATURE_OPTIONS.find((o) => o.value === 'access_log')
        ).toMatchObject({ label: 'Access log' })
        expect(
            RUNTIME_FEATURE_OPTIONS.find((o) => o.value === 'gateway')
        ).toMatchObject({ label: 'Remote runtime gateway' })
        expect(RUNTIME_SCOPE_LABELS['gateway.exchange']).toBe(
            'Gateway exchange'
        )
        expect(RUNTIME_SCOPE_LABELS['sidecars.manage']).toBe('Sidecars manage')
    })
})

describe('policy drafts', () => {
    it('starts from an empty organization draft with no revision', () => {
        expect(createPolicyDraftDefaults()).toEqual({
            scopeKind: 'organization',
            projectId: '',
            deploymentId: '',
            allowedFeatures: [],
            deniedProcedures: [],
            allowedScopes: [],
            revision: null,
        })
    })

    it('round-trips an existing policy into editable draft fields', () => {
        const draft = policyDraftFromPolicy(policy)
        expect(draft).toMatchObject({
            scopeKind: 'project',
            projectId: PROJECT_ID,
            deploymentId: '',
            allowedFeatures: ['identity', 'logs'],
            deniedProcedures: ['logs.stream'],
            allowedScopes: ['identity', 'logs.read'],
            revision: 3,
        })
        expect(
            policyDraftFromPolicy({
                ...policy,
                scopeKind: 'deployment',
                scopeRef: DEPLOYMENT_ID,
                projectId: null,
                deploymentId: DEPLOYMENT_ID,
            }).deploymentId
        ).toBe(DEPLOYMENT_ID)
    })

    it('toggles list values without mutating the original list', () => {
        const original = ['identity'] as const
        const added = toggleListValue(original, 'logs')
        expect(added).toEqual(['identity', 'logs'])
        expect(original).toEqual(['identity'])
        expect(toggleListValue(added, 'identity')).toEqual(['logs'])
    })
})

describe('policy draft validation', () => {
    it('requires a target for project and deployment scope', () => {
        expect(
            validatePolicyDraft({
                ...createPolicyDraftDefaults('project'),
                projectId: '',
            })
        ).toContainEqual(expect.objectContaining({ field: 'projectId' }))
        expect(
            validatePolicyDraft({
                ...createPolicyDraftDefaults('deployment'),
                deploymentId: '',
            })
        ).toContainEqual(expect.objectContaining({ field: 'deploymentId' }))
        expect(
            validatePolicyDraft(createPolicyDraftDefaults('organization'))
        ).toEqual([])
    })

    it('rejects empty or unknown denied procedure entries', () => {
        const draft = {
            ...createPolicyDraftDefaults(),
            deniedProcedures: ['logs.query', 'unknown.procedure'],
        }
        expect(validatePolicyDraft(draft, ['logs.query'])).toHaveLength(1)
        expect(
            validatePolicyDraft(draft, ['logs.query', 'unknown.procedure'])
        ).toEqual([])
        expect(
            validatePolicyDraft({
                ...createPolicyDraftDefaults(),
                deniedProcedures: ['  '],
            })
        ).toContainEqual(expect.objectContaining({ field: 'deniedProcedures' }))
    })
})

describe('policy summary and scope label', () => {
    it('summarises counts and names each scope honestly', () => {
        expect(policySummary(policy)).toBe(
            '2 features · 1 denied procedures · 2 scopes'
        )
        expect(scopeLabel(policy)).toBe('Project 11111111')
        expect(
            scopeLabel({
                scopeKind: 'organization',
                scopeRef: ORG,
                projectId: null,
                deploymentId: null,
            })
        ).toBe('Organization')
        expect(
            scopeLabel({
                scopeKind: 'deployment',
                scopeRef: DEPLOYMENT_ID,
                projectId: null,
                deploymentId: DEPLOYMENT_ID,
            })
        ).toBe('Deployment 22222222')
    })
})
