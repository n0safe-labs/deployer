import { describe, expect, it } from 'vitest'

import { NoEnabledApplicationsError } from '../../core/errors'

import { ApplicationDetector } from './application-detector.service'

import type { TurboRunner } from '../turbo-runner/turbo-runner.service'
import type { WorkspaceScanner } from '../workspace-scanner/workspace-scanner.service'

import type { TurboTask } from '../../core/schemas'

/**
 * The detection rule, encoded as a test.
 *
 * Turbo's answer is the input: these cases pin the two halves of the rule that a
 * future edit is most likely to break
 *
 *  - an application is a workspace under `apps/` with NO dependents
 *    (`apps/api/shared` is under `apps/` and is a library: the tier apps import it)
 *  - a graph with no such workspace is a typed refusal, because building an empty
 *    union means every application boots against packages that were never published
 *
 * and they assert that nothing else (a profile, an env value, a list of names) can
 * change the answer.
 */

/** One task of Turbo's dry run: only the fields the detector reads. */
function task(
    pkg: string,
    directory: string,
    imports: string[] = []
): TurboTask {
    return {
        package: pkg,
        directory,
        dependents: [],
        dependencies: imports.map((name) => `${name}#build`),
    }
}

function detectorFor(tasks: TurboTask[]): ApplicationDetector {
    // The detector asks Turbo for the plan and the scanner only when Turbo cannot see `apps/`.
    const turbo = {
        buildPlan: () => Promise.resolve({ tasks }),
    } as unknown as TurboRunner
    const scanner = {
        scan: () => ({ workspaces: new Map() }),
    } as unknown as WorkspaceScanner
    return new ApplicationDetector(turbo, scanner)
}

describe('ApplicationDetector', () => {
    it('takes the dependency-free workspaces under apps/ as the applications', async () => {
        const detector = detectorFor([
            task('@deployer/shared', 'apps/api/shared'),
            task('@deployer/bff', 'apps/api/tier/bff', ['@deployer/shared']),
            task('@deployer/bff', 'apps/api/tier/bff'),
            task('@deployer/svc-fleet', 'apps/api/tier/fleet'),
            task('@deployer/setup', 'apps/setup'),
            task('@deployer/dashboard', 'apps/dashboard'),
            task('@deployer/doc', 'apps/doc'),
            task('@deployer/tokens', 'packages/tokens'),
        ])

        await expect(detector.detect('/repo')).resolves.toEqual([
            '@deployer/bff',
            '@deployer/dashboard',
            '@deployer/doc',
            '@deployer/setup',
            '@deployer/svc-fleet',
        ])
    })

    it('never treats a package outside apps/ as an application, even with no dependents', async () => {
        const detector = detectorFor([
            task('@deployer/bff', 'apps/api/tier/bff'),
            task('@deployer/catalog-tooling', 'packages/catalog-tooling'),
        ])

        await expect(detector.detect('/repo')).resolves.toEqual([
            '@deployer/bff',
        ])
    })

    it('reads the edges in either direction: a workspace stops being an application once something imports it', async () => {
        const standalone = await detectorFor([
            task('@deployer/web', 'apps/web'),
            task('@deployer/dashboard', 'apps/dashboard'),
        ]).detect('/repo')
        expect(standalone).toContain('@deployer/web')

        const nowImported = await detectorFor([
            task('@deployer/web', 'apps/web'),
            task('@deployer/dashboard', 'apps/dashboard', ['@deployer/web']),
        ]).detect('/repo')
        expect(nowImported).not.toContain('@deployer/web')
    })

    it('refuses a graph with no application under apps/', async () => {
        const detector = detectorFor([
            task('@deployer/tokens', 'packages/tokens'),
        ])

        await expect(detector.detect('/repo')).rejects.toBeInstanceOf(
            NoEnabledApplicationsError
        )
    })
})
