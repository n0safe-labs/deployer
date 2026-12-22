import { describe, expect, it } from 'vitest'

import {
    boundLogLines,
    classifyComposeOwnership,
    composeHashOf,
    expectedHashConflict,
    nextStatusAfterOutcome,
    splitServiceOutcomes,
    staleRowVersionReason,
    transitionFor,
} from './compose-stack.rules'

describe('compose stack pure rules', () => {
    it('hashes compose content deterministically and checks expected hashes', () => {
        const hash = composeHashOf('services: {}')
        expect(hash).toMatch(/^[0-9a-f]{64}$/)
        expect(composeHashOf('services: {}')).toBe(hash)
        expect(expectedHashConflict('services: {}', hash)).toBeNull()
        expect(expectedHashConflict('services: {}', '0'.repeat(64))).toContain(
            'Expected compose hash'
        )
    })

    it('computes explicit transitions and status results', () => {
        expect(transitionFor('running', 'up').ok).toBe(true)
        expect(transitionFor('stopped', 'down').ok).toBe(true)
        expect(transitionFor('removing', 'up').ok).toBe(false)
        expect(transitionFor('deploying', 'down').ok).toBe(false)
        expect(nextStatusAfterOutcome('up', 'succeeded', 'stopped')).toBe(
            'running'
        )
        expect(nextStatusAfterOutcome('down', 'succeeded', 'running')).toBe(
            'stopped'
        )
        expect(nextStatusAfterOutcome('redeploy', 'partial', 'running')).toBe(
            'degraded'
        )
        expect(nextStatusAfterOutcome('up', 'refused', 'degraded')).toBe(
            'degraded'
        )
        expect(staleRowVersionReason(1, 2)).toContain('Stale row version')
        expect(staleRowVersionReason(2, 2)).toBeNull()
    })

    it('classifies ownership labels and detects foreign owners', () => {
        const adopted = classifyComposeOwnership(
            [
                {
                    kind: 'container',
                    id: 'c1',
                    name: 'web',
                    labels: {
                        'com.docker.compose.project': 'shop',
                        'com.docker.compose.service': 'web',
                    },
                },
                {
                    kind: 'service',
                    id: 's1',
                    name: 'api',
                    labels: {
                        'deployer.deployment_id': 'stack-1',
                        'deployer.compose_service': 'api',
                    },
                },
            ],
            { id: 'stack-1', name: 'shop', origin: 'adopted' }
        )
        expect(adopted.conflicts).toEqual([])
        expect(adopted.owned.map((entry) => entry.id)).toEqual(['c1', 's1'])

        const conflict = classifyComposeOwnership(
            [
                {
                    kind: 'container',
                    id: 'c2',
                    name: 'web',
                    labels: {
                        'com.docker.compose.project': 'shop',
                        'deployer.deployment_id': 'other-deployment',
                    },
                },
            ],
            { id: 'stack-1', name: 'shop', origin: 'managed' }
        )
        expect(conflict.owned).toEqual([])
        expect(conflict.conflicts).toEqual([
            { resource: 'container web', owner: 'deployment other-deployment' },
        ])
    })

    it('splits per-service results and bounds redacted logs', () => {
        expect(
            splitServiceOutcomes({
                web: { status: 'succeeded' },
                worker: { status: 'failed', error: 'exit 1' },
                cache: { status: 'skipped' },
            })
        ).toEqual({
            succeeded: ['web'],
            failed: [{ service: 'worker', error: 'exit 1' }],
        })
        const logs = boundLogLines(['PASSWORD=abc', 'line 2', 'line 3'], 2)
        expect(logs.truncated).toBe(true)
        expect(logs.lines).toEqual(['line 2', 'line 3'])
        expect(boundLogLines(['TOKEN=secret'], 1).lines).toEqual([
            'TOKEN=[redacted]',
        ])
    })
})
