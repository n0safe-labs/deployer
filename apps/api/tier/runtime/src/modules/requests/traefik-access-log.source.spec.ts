import { describe, expect, it } from 'vitest'

import { parseTraefikAccessLogLine } from './requests.parser'
import {
    describeSource,
    toTraefikIngress,
    traefikAccessLogUsable,
} from './traefik-access-log.source'

function ingress(
    args: readonly string[],
    labels?: Readonly<Record<string, string>>
) {
    return toTraefikIngress(
        'container-id',
        {
            Image: 'traefik:v3.6',
            Names: ['/deployer-traefik.1.abc'],
            ...(labels === undefined ? {} : { Labels: labels }),
        },
        {
            Name: '/deployer-traefik.1.abc',
            Args: [...args],
            Config: { Cmd: [], Image: 'traefik:v3.6' },
        }
    )
}

describe('toTraefikIngress', () => {
    it('recognises stdout JSON access logs', () => {
        const source = ingress(['--accesslog=true', '--accesslog.format=json'])
        expect(source).toMatchObject({
            name: 'deployer-traefik',
            accessLogEnabled: true,
            accessLogFormat: 'json',
            writesToFile: false,
        })
        expect(traefikAccessLogUsable(source)).toBe(true)
    })

    it('accepts the dev compose flags with dropped headers and parses v3.6 JSON stdout', () => {
        const source = ingress([
            '--log.level=INFO',
            '--accesslog=true',
            '--accesslog.format=json',
            '--accesslog.fields.headers.defaultmode=drop',
        ])
        expect(traefikAccessLogUsable(source)).toBe(true)

        const event = parseTraefikAccessLogLine(
            JSON.stringify({
                ClientAddr: '203.0.113.7:53124',
                ClientHost: '203.0.113.7',
                RequestHost: 'api.deployer.localhost',
                RequestMethod: 'GET',
                RequestPath: '/health',
                DownstreamStatus: 200,
                StartUTC: '2026-12-18T12:34:56.789Z',
                Duration: 1_500_000,
                DownstreamContentSize: 2,
                RouterName: 'api@docker',
                ServiceName: 'api@docker',
                entryPointName: 'web',
            })
        )
        expect(event).toMatchObject({
            method: 'GET',
            host: 'api.deployer.localhost',
            path: '/health',
            status: 200,
            entryPoint: 'web',
        })
    })

    it('treats a missing --accesslog as not configured', () => {
        const source = ingress(['--log.level=INFO'])
        expect(source.accessLogEnabled).toBe(false)
        expect(source.accessLogFormat).toBeNull()
        expect(traefikAccessLogUsable(source)).toBe(false)
    })

    it('rejects the common format and a file destination', () => {
        const common = ingress([
            '--accesslog=true',
            '--accesslog.format=common',
        ])
        expect(common.accessLogFormat).toBe('common')
        expect(traefikAccessLogUsable(common)).toBe(false)

        const file = ingress([
            '--accesslog=true',
            '--accesslog.format=json',
            '--accesslog.filepath=/var/log/traefik.json',
        ])
        expect(file.writesToFile).toBe(true)
        expect(traefikAccessLogUsable(file)).toBe(false)
    })

    it('reads flags from the image command as well as inspect Args', () => {
        const source = toTraefikIngress(
            'container-id',
            {},
            {
                Name: '/traefik',
                Args: [],
                Config: {
                    Cmd: ['--accesslog=true', '--accesslog.format=json'],
                    Image: 'traefik:v3.6',
                },
            }
        )
        expect(traefikAccessLogUsable(source)).toBe(true)
        expect(source.image).toBe('traefik:v3.6')
    })

    it('marks the platform ingress from its role label', () => {
        const source = ingress(
            ['--accesslog=true', '--accesslog.format=json'],
            {
                'deployer.platform.role': 'ingress',
            }
        )
        expect(source.platformManaged).toBe(true)

        expect(ingress([]).platformManaged).toBe(false)
    })

    it('tells a platform-managed ingress to reconcile, not to add flags by hand', () => {
        const managed = ingress([], {
            'deployer.platform.role': 'ingress',
        })
        expect(describeSource(managed)).toContain('older spec')
        expect(describeSource(managed)).toContain('Reconcile')

        const managedCommon = ingress(
            ['--accesslog=true', '--accesslog.format=common'],
            { 'deployer.platform.role': 'ingress' }
        )
        expect(describeSource(managedCommon)).toContain('older spec')

        const external = ingress([])
        expect(describeSource(external)).toContain(
            'running without access logs'
        )
        expect(describeSource(external)).toContain('--accesslog=true')
    })
})
