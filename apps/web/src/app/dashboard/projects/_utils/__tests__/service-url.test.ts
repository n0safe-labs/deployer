import { describe, expect, it } from 'vitest'

import { NO_PUBLIC_URL, laneLabel, serviceUrl } from '../service-url'

import type { ServiceUrlState } from '../service-url'

/** The explicit no-URL copy, asserting the state really has no URL. */
function reasonOf(state: ServiceUrlState): string {
    return state.url === null ? state.reason : ''
}

const LANES = {
    local: 'deployer.localhost',
    private: 'deployer.internal',
    public: 'apps.example.com',
}

describe('laneLabel', () => {
    it('joins service and project into a DNS label', () => {
        expect(laneLabel('api', 'shop')).toBe('api-shop')
    })

    it('sanitizes case, punctuation and edges', () => {
        expect(laneLabel('My API', 'Shop_2')).toBe('my-api-shop-2')
        expect(laneLabel('--api--', '')).toBe('api')
    })
})

describe('serviceUrl', () => {
    it('prefers the URL the deployment recorded', () => {
        expect(
            serviceUrl({
                domainUrl: 'https://api.example.com',
                serviceName: 'api',
                projectName: 'shop',
                lanes: LANES,
            })
        ).toEqual({ url: 'https://api.example.com', source: 'deployment' })
    })

    it('derives the public lane host when no domain is mapped', () => {
        expect(
            serviceUrl({
                domainUrl: null,
                serviceName: 'api',
                projectName: 'shop',
                visibility: 'public',
                lanes: LANES,
            })
        ).toEqual({
            url: 'https://api-shop.apps.example.com',
            source: 'public',
        })
    })

    it('never puts a private service on the public lane', () => {
        expect(
            serviceUrl({
                serviceName: 'api',
                projectName: 'shop',
                visibility: 'private',
                lanes: LANES,
            })
        ).toEqual({
            url: 'http://api-shop.deployer.internal',
            source: 'private',
        })
    })

    it('falls back to the local lane when only it is on', () => {
        expect(
            serviceUrl({
                serviceName: 'api',
                projectName: 'shop',
                lanes: { ...LANES, private: null, public: null },
            })
        ).toEqual({
            url: 'http://api-shop.deployer.localhost',
            source: 'local',
        })
    })

    it('names the missing backend field instead of inventing a URL', () => {
        const state = serviceUrl({
            serviceName: 'api',
            projectName: 'shop',
            lanes: null,
        })
        expect(state.url).toBeNull()
        expect(reasonOf(state)).toContain(NO_PUBLIC_URL)
        expect(reasonOf(state)).toContain('getIngress().domains')
    })

    it('explains a missing service or project name', () => {
        const state = serviceUrl({ domainUrl: '' })
        expect(state.url).toBeNull()
        expect(reasonOf(state)).toContain('service/project name')
    })
})
