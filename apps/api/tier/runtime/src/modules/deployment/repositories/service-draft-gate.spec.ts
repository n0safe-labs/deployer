import { describe, expect, it } from 'vitest'

import { DeploymentRefused } from '../../../core/runtime.errors'
import {
    SERVICE_DRAFT_REASON,
    SERVICE_DRAFT_REFUSAL_CODE,
} from '../rules/service-draft.guard'

import { assertServiceDeployable } from './service-draft-gate'

describe('assertServiceDeployable', () => {
    it('allows active and absent states (legacy rows)', () => {
        expect(() => {
            assertServiceDeployable('active')
        }).not.toThrow()
        expect(() => {
            assertServiceDeployable(null)
        }).not.toThrow()
        expect(() => {
            assertServiceDeployable(undefined)
        }).not.toThrow()
    })

    it('refuses draft with typed DeploymentRefused code service_draft naming publish', () => {
        expect(() => {
            assertServiceDeployable('draft')
        }).toThrow(DeploymentRefused)
        try {
            assertServiceDeployable('draft')
        } catch (error) {
            expect(error).toBeInstanceOf(DeploymentRefused)
            expect((error as DeploymentRefused).code).toBe(
                SERVICE_DRAFT_REFUSAL_CODE
            )
            expect((error as DeploymentRefused).reason).toBe(
                SERVICE_DRAFT_REASON
            )
            expect((error as DeploymentRefused).reason).toMatch(
                /draft.*publish/i
            )
        }
    })
})
