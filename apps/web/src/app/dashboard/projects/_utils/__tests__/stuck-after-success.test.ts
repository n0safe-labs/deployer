import { describe, expect, it } from 'vitest'

import {
    STUCK_COPY,
    selectStuckAfterSuccess,
    type ServingReplica,
    type StuckAfterSuccessInput,
} from '../stuck-after-success'

const replica = (status: string, health: string): ServingReplica => ({
    status,
    health,
})

function select(overrides: Partial<StuckAfterSuccessInput>) {
    return selectStuckAfterSuccess({
        status: 'success',
        domainUrl: null,
        laneUrl: null,
        healthCheckUrl: null,
        replicas: [],
        ...overrides,
    })
}

describe('selectStuckAfterSuccess', () => {
    it('does nothing for a run that is not successful', () => {
        const state = select({ status: 'failed', domainUrl: 'https://a.test' })

        expect(state.stuck).toBe(false)
        expect(state.reason).toBe('not-success')
    })

    it('flags a successful run with no route at all', () => {
        const state = select({})

        expect(state.stuck).toBe(true)
        expect(state.reason).toBe('no-route')
        expect(state.route).toBeNull()
        expect(state.evidence.join(' ')).toMatch(/no domain was recorded/i)
    })

    it('flags a route with no listed container in the environment', () => {
        const state = select({ domainUrl: 'https://api.example.test' })

        expect(state.stuck).toBe(true)
        expect(state.reason).toBe('no-replica')
        expect(state.evidence.join(' ')).toMatch(
            /no container of this service/i
        )
    })

    it('flags listed containers where none is running and healthy', () => {
        const state = select({
            domainUrl: 'https://api.example.test',
            replicas: [
                replica('exited', 'unhealthy'),
                replica('restarting', 'starting'),
            ],
        })

        expect(state.stuck).toBe(true)
        expect(state.reason).toBe('no-serving-replica')
        expect(state.evidence.join(' ')).toMatch(/2 container\(s\) listed/i)
        expect(state.evidence.join(' ')).toMatch(/unhealthy/)
    })

    it('treats a running container without a healthcheck as serving', () => {
        const state = select({
            domainUrl: 'https://api.example.test',
            replicas: [replica('running', 'none')],
        })

        expect(state.stuck).toBe(false)
        expect(state.reason).toBe('serving')
    })

    it('accepts the lane URL when the run recorded no domain', () => {
        const state = select({
            laneUrl: 'http://svc-proj.localhost',
            replicas: [replica('running', 'healthy')],
        })

        expect(state.route).toBe('http://svc-proj.localhost')
        expect(state.stuck).toBe(false)
    })

    it('never claims a stuck run while the container list is unavailable', () => {
        const state = select({
            domainUrl: 'https://api.example.test',
            replicasUnknown: true,
        })

        expect(state.stuck).toBe(false)
        expect(state.reason).toBe('no-replica-data')
    })

    it('does not call it "no route" before the ingress/service data loads', () => {
        const state = select({ routeDataMissing: true })

        expect(state.stuck).toBe(false)
        expect(state.reason).toBe('no-route-data')
    })

    it('always says which facts it cannot see', () => {
        const withProbe = select({
            domainUrl: 'https://a.test',
            healthCheckUrl: 'https://a.test/health',
            replicas: [replica('running', 'healthy')],
        })
        const withoutProbe = select({ domainUrl: 'https://a.test' })

        for (const state of [withProbe, withoutProbe]) {
            const report = state.notReported.join(' ')
            expect(report).toMatch(/no post-deploy route probe/i)
            expect(report).toMatch(/containers on other nodes/i)
        }
        expect(withProbe.notReported.join(' ')).toMatch(
            /https:\/\/a\.test\/health/
        )
        expect(withoutProbe.notReported.join(' ')).toMatch(
            /no health check url/i
        )
    })

    it('names a cause for every stuck reason it can produce', () => {
        expect(Object.keys(STUCK_COPY).sort()).toEqual(
            ['no-replica', 'no-route', 'no-serving-replica'].sort()
        )
    })
})
