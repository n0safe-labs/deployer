import { describe, expect, it } from 'vitest'

import {
    toTraefikIngress,
    traefikAccessLogUsable,
} from './traefik-access-log.source'

function ingress(args: readonly string[]) {
    return toTraefikIngress(
        'container-id',
        { Image: 'traefik:v3.6', Names: ['/deployer-traefik.1.abc'] },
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
})
