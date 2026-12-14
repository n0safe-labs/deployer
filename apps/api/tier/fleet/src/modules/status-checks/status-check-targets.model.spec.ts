import { describe, expect, it } from 'vitest'

import type { SupervisedRoute } from '@deployer/shared/core/modules/platform-ingress/services/platform-routes-source/platform-routes-source.service'

import {
    buildProbeTarget,
    isProbeableHost,
    isProbeablePath,
    resolveStatusCheckTargets,
} from './status-check-targets.model'

const route = (
    over: Partial<SupervisedRoute> & Pick<SupervisedRoute, 'target'>
): SupervisedRoute => ({
    name: 'deploy-example',
    label: null,
    hosts: ['app.example.com'],
    visibility: 'public',
    source: 'custom-domain',
    basePath: null,
    ...over,
})

const deployments = [
    { containerName: 'web-1', serviceId: 'svc-web' },
    { containerName: 'api-1', serviceId: 'svc-api' },
]

describe('probe target construction', () => {
    it('uses https on the published host and keeps the base path', () => {
        expect(buildProbeTarget('App.Example.com', '/api')).toEqual({
            host: 'app.example.com',
            path: '/api',
            url: 'https://app.example.com/api',
        })
        expect(buildProbeTarget('app.example.com', null)).toEqual({
            host: 'app.example.com',
            path: null,
            url: 'https://app.example.com/',
        })
    })

    it('refuses addresses a published route must never supply', () => {
        for (const host of [
            'localhost',
            '127.0.0.1',
            '169.254.169.254',
            'metadata.google.internal',
            'printer.local',
            'single-label',
            'app..example.com',
            '-bad.example.com',
            'app.example.com:8443',
        ]) {
            expect(isProbeableHost(host), host).toBe(false)
        }
        expect(isProbeableHost('app.example.com')).toBe(true)
        expect(isProbeableHost('xn--bcher-kva.example')).toBe(true)
    })

    it('refuses traversal and non-path characters', () => {
        expect(isProbeablePath('/api/v1')).toBe(true)
        expect(isProbeablePath('/../admin')).toBe(false)
        expect(isProbeablePath('/api?x=1')).toBe(false)
        expect(isProbeablePath('api')).toBe(false)
    })
})

describe('route to service resolution', () => {
    it('maps a public custom-domain route to the service of its container', () => {
        const targets = resolveStatusCheckTargets(
            [
                route({
                    target: { kind: 'container', name: 'web-1', port: 3000 },
                }),
            ],
            deployments
        )
        expect(targets.get('svc-web')).toEqual({
            serviceId: 'svc-web',
            host: 'app.example.com',
            path: null,
            url: 'https://app.example.com/',
        })
    })

    it('ignores generated lanes, private routes, URL backends and api routes', () => {
        expect(
            resolveStatusCheckTargets(
                [
                    route({
                        source: 'deployment',
                        target: {
                            kind: 'container',
                            name: 'web-1',
                            port: 3000,
                        },
                    }),
                    route({
                        visibility: 'private',
                        target: {
                            kind: 'container',
                            name: 'web-1',
                            port: 3000,
                        },
                    }),
                    route({
                        target: { kind: 'url', url: 'http://10.0.0.5:8080' },
                    }),
                    route({ target: { kind: 'api' }, label: 'api' }),
                ],
                deployments
            ).size
        ).toBe(0)
    })

    it('never turns an internal address into a target', () => {
        const targets = resolveStatusCheckTargets(
            [
                route({
                    hosts: ['169.254.169.254'],
                    target: { kind: 'container', name: 'web-1', port: 3000 },
                }),
                route({
                    hosts: ['localhost'],
                    target: { kind: 'container', name: 'api-1', port: 3000 },
                }),
            ],
            deployments
        )
        expect(targets.size).toBe(0)
    })

    it('resolves a weighted canary through both containers', () => {
        const targets = resolveStatusCheckTargets(
            [
                route({
                    target: {
                        kind: 'weighted',
                        servers: [
                            { name: 'web-1', port: 3000, weight: 90 },
                            { name: 'api-1', port: 3000, weight: 10 },
                        ],
                    },
                }),
            ],
            deployments
        )
        expect([...targets.keys()]).toEqual(['svc-web', 'svc-api'])
    })

    it('keeps the first published route per service and its base path', () => {
        const targets = resolveStatusCheckTargets(
            [
                route({
                    hosts: ['primary.example.com'],
                    basePath: '/app',
                    target: { kind: 'container', name: 'web-1', port: 3000 },
                }),
                route({
                    hosts: ['secondary.example.com'],
                    target: { kind: 'container', name: 'web-1', port: 3000 },
                }),
            ],
            deployments
        )
        expect(targets.get('svc-web')?.url).toBe(
            'https://primary.example.com/app'
        )
    })
})
