import { describe, expect, it } from 'vitest'

import { SERVICE_RUNNER_TYPES } from '@deployer/contracts-common'
import {
    buildConfigDraft,
    buildConfigFields,
    serviceRunnerUnavailableReason,
} from '@deployer/contracts-entities'

import { builderConfigIssues } from './service-config-validation/service-config-validation'

/**
 * PROJ-045: what the Build tab offers must be what the write path accepts.
 * `buildConfigDraft` is the form's seed; `builderConfigIssues` is the gate.
 */
describe('runner build config write path', () => {
    it('accepts a fresh draft for every runnable runner', () => {
        for (const runnerId of SERVICE_RUNNER_TYPES) {
            if (buildConfigFields(runnerId).length === 0) continue
            expect(
                builderConfigIssues(runnerId, buildConfigDraft(runnerId)),
                runnerId
            ).toBeNull()
        }
    })

    it('refuses an id the runner table does not know, with the reason', () => {
        const issue = builderConfigIssues('dockerfile' as never, {
            dockerfilePath: 'Dockerfile',
        })

        expect(issue?.field).toBe('builderConfig')
        expect(issue?.issues.join(' ')).toContain(
            "'dockerfile' is not a registered service runner"
        )
    })

    it('still validates a config against the runner it was saved for', () => {
        expect(
            builderConfigIssues('compose', { strategy: 'rolling' })
        ).not.toBeNull()
        // A complete manual config with an unknown strategy is refused by the
        // schema's enum, not by a missing required key.
        expect(
            builderConfigIssues('manual', {
                strategy: 'replay',
                networkMode: 'bridge',
                gracefulShutdownSeconds: 30,
            })
        ).not.toBeNull()
    })

    it('names the unavailable runners the form must not offer as runnable', () => {
        expect(serviceRunnerUnavailableReason('worker-runtime')).toMatch(
            /runtime/i
        )
        expect(serviceRunnerUnavailableReason('kubernetes')).toBeNull()
        expect(serviceRunnerUnavailableReason('nomad')).toBeNull()
        expect(serviceRunnerUnavailableReason('manual')).toBeNull()
    })
})
