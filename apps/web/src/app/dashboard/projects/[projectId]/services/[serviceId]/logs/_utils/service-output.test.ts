import { describe, expect, it } from 'vitest'

import {
    latestDeployment,
    preferredContainer,
    serviceOutputState,
} from './service-output'

const container = (
    id: string,
    status: string,
    updatedAt: string,
    name = id
) => ({ id, name, status, updatedAt })

describe('serviceOutputState', () => {
    it('says a service with nothing deployed has not started', () => {
        expect(
            serviceOutputState({
                containerCount: 0,
                runningCount: 0,
                hasDeployment: false,
                listFailed: false,
            })
        ).toBe('not-started')
    })

    it('reports a deployment with no container as deployment-only output', () => {
        expect(
            serviceOutputState({
                containerCount: 0,
                runningCount: 0,
                hasDeployment: true,
                listFailed: false,
            })
        ).toBe('deployment-only')
    })

    it('says the node is unreachable instead of blaming the service', () => {
        expect(
            serviceOutputState({
                containerCount: 0,
                runningCount: 0,
                hasDeployment: true,
                listFailed: true,
            })
        ).toBe('node-unreachable')
    })

    it('reports a previous container when nothing is running', () => {
        expect(
            serviceOutputState({
                containerCount: 1,
                runningCount: 0,
                hasDeployment: true,
                listFailed: false,
            })
        ).toBe('previous-container')
    })

    it('reports live when a replica runs', () => {
        expect(
            serviceOutputState({
                containerCount: 2,
                runningCount: 1,
                hasDeployment: true,
                listFailed: false,
            })
        ).toBe('live')
    })
})

describe('preferredContainer', () => {
    it('picks a running replica over a newer stopped one', () => {
        expect(
            preferredContainer([
                container('old', 'running', '2026-11-17T09:00:00.000Z'),
                container('new', 'exited', '2026-11-17T10:00:00.000Z'),
            ])?.id
        ).toBe('old')
    })

    it('falls back to the newest stopped container', () => {
        expect(
            preferredContainer([
                container('older', 'exited', '2026-11-17T09:00:00.000Z'),
                container('newer', 'exited', '2026-11-17T10:00:00.000Z'),
            ])?.id
        ).toBe('newer')
    })
})

describe('latestDeployment', () => {
    it('returns the most recently updated run', () => {
        expect(
            latestDeployment([
                {
                    id: 'a',
                    status: 'success',
                    updatedAt: '2026-11-17T09:00:00.000Z',
                },
                {
                    id: 'b',
                    status: 'failed',
                    updatedAt: '2026-11-17T10:00:00.000Z',
                },
            ])?.id
        ).toBe('b')
    })
})
