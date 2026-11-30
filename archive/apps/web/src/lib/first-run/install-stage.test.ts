import { describe, expect, it } from 'vitest'

import { installStage } from './install-stage'

describe('installStage', () => {
    it('reads the ladder from zero to live', () => {
        expect(installStage({ nodes: 0 })).toBe('bare')
        expect(
            installStage({ nodes: 1, projects: 1, services: 0, runs: 0 })
        ).toBe('fleet-no-workload')
        expect(
            installStage({ nodes: 1, projects: 1, services: 2, runs: 0 })
        ).toBe('workload-no-run')
        expect(
            installStage({ nodes: 1, projects: 1, services: 2, runs: 3 })
        ).toBe('live')
    })

    it('a zero node wins over every later count', () => {
        expect(
            installStage({ nodes: 0, projects: 4, services: 9, runs: 20 })
        ).toBe('bare')
    })

    it('an unread count never decides', () => {
        // No fleet read: a project list can still say "no workload".
        expect(installStage({ projects: 0 })).toBe('fleet-no-workload')
        // Services exist, runs were never read: not live, not "no run".
        expect(installStage({ projects: 1, services: 3 })).toBeNull()
        // Nothing read at all.
        expect(installStage({})).toBeNull()
    })
})
