import { describe, expect, it } from 'vitest'

import type { TemplateRollout } from '@deployer/bff-contracts'

import {
    canManageTemplateCatalogue,
    latestRolloutFor,
    registryEventStateWord,
    rolloutProvenanceView,
    verifiedBadgeView,
    rolloutStateView,
    verificationModeView,
} from './model'

const rollout: TemplateRollout = {
    id: '00000000-0000-4000-8000-000000000001',
    installationId: '00000000-0000-4000-8000-000000000002',
    templateId: '00000000-0000-4000-8000-000000000003',
    projectId: '00000000-0000-4000-8000-000000000004',
    serviceId: '00000000-0000-4000-8000-000000000005',
    fromVersion: '1.0.0',
    toVersion: '2.0.0',
    transformIds: ['step-1'],
    mode: 'apply-service',
    state: 'applied',
    deploymentId: '00000000-0000-4000-8000-000000000006',
    provenance: {
        fromConfigSha256: 'aaaaaaaaaaaaaaaaaaaaaaaa',
        toConfigSha256: 'bbbbbbbbbbbbbbbbbbbbbbbb',
        secretValue: 'must-not-be-shown',
    },
    error: null,
    requestedBy: 'user-1',
    createdAt: '2026-12-08T00:00:00.000Z',
    updatedAt: '2026-12-08T00:00:00.000Z',
    appliedAt: '2026-12-08T00:00:00.000Z',
}

describe('templates G07-F5 model helpers', () => {
    it('distinguishes deploy-smoke evidence and typed dependency refusals from install-shape', () => {
        expect(
            verificationModeView({
                state: 'refused',
                version: '1.0.0',
                checkedAt: null,
                evidence: {
                    mode: 'deploy-smoke',
                    dependency: 'deployment-runner',
                    deploymentId: null,
                    deploymentStatus: null,
                },
            })
        ).toMatchObject({
            mode: 'deploy-smoke',
            dependency: 'deployment-runner',
            refusal: 'Refused: dependency deployment-runner is unavailable',
        })
        expect(
            verificationModeView({
                state: 'verified',
                version: '1.0.0',
                checkedAt: null,
                evidence: { mode: 'deploy-smoke', deploymentId: 'dep-1' },
            })
        ).toMatchObject({
            mode: 'deploy-smoke',
            deploymentId: 'dep-1',
            refusal: null,
        })
        expect(
            verificationModeView({
                state: 'verified',
                version: '1.0.0',
                checkedAt: null,
                evidence: { mode: 'install-shape' },
            })
        ).toMatchObject({
            mode: 'install-shape',
            label: 'Install shape preflight (no deployment)',
        })
    })

    it('presents every persisted rollout state with an honest tone', () => {
        expect(rolloutStateView('applied')).toMatchObject({ tone: 'live' })
        expect(rolloutStateView('config-pending')).toMatchObject({
            tone: 'motion',
        })
        expect(rolloutStateView('refused')).toMatchObject({ tone: 'fault' })
        expect(rolloutStateView('failed')).toMatchObject({ tone: 'fault' })
    })

    it('shows only safe provenance digests and ids, never extra config values', () => {
        const view = rolloutProvenanceView(rollout)
        expect(view).toMatchObject({
            fromVersion: '1.0.0',
            toVersion: '2.0.0',
            deploymentId: rollout.deploymentId,
            transformIds: ['step-1'],
            fromConfigSha256: 'aaaaaaaaaaaa',
            toConfigSha256: 'bbbbbbbbbbbb',
        })
        expect(JSON.stringify(view)).not.toContain('must-not-be-shown')
    })

    it('selects the latest rollout for an installation and labels events', () => {
        expect(latestRolloutFor([rollout], rollout.installationId)?.id).toBe(
            rollout.id
        )
        expect(latestRolloutFor([rollout], 'another-installation')).toBeNull()
        expect(registryEventStateWord('succeeded')).toBe('Succeeded')
        expect(registryEventStateWord('refused')).toBe('Refused')
        expect(registryEventStateWord('failed')).toBe('Failed')
        expect(verifiedBadgeView({ state: 'refused' })).toEqual({
            tone: 'fault',
            word: 'Verification refused',
        })
    })

    it('gates registry/template management to platform admins only', () => {
        expect(canManageTemplateCatalogue('superAdmin')).toBe(true)
        expect(canManageTemplateCatalogue('admin')).toBe(true)
        expect(canManageTemplateCatalogue('operator')).toBe(false)
        expect(canManageTemplateCatalogue('user')).toBe(false)
        expect(canManageTemplateCatalogue(null)).toBe(false)
    })
})
