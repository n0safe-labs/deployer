import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'

import { sealComposeRuntimeArtifact } from './docker-compose-builder.strategy'

function seal(source: string) {
    return sealComposeRuntimeArtifact({
        source,
        projectName: 'deployer-abc123def456',
        deploymentId: 'dep-1',
        serviceId: 'svc-1',
    })
}

function documentOf(text: string): Record<string, unknown> {
    return parse(text) as Record<string, unknown>
}

describe('sealing a compose file for the runtime', () => {
    it('pins every built service to the tag compose produced and drops the build block', () => {
        const sealed = seal(
            [
                'services:',
                '  web:',
                '    build: .',
                '    ports: ["80:3000"]',
                '  db:',
                '    image: postgres:16',
            ].join('\n')
        )
        const document = documentOf(sealed.text)
        const services = document.services as Record<
            string,
            Record<string, unknown>
        >
        expect(services.web?.image).toBe('deployer-abc123def456-web')
        expect(services.web?.build).toBeUndefined()
        expect(services.db?.image).toBe('postgres:16')
        expect(sealed.built).toBe(1)
        expect(sealed.services).toBe(2)
    })

    it('turns a bind mount into a named volume and keeps the target and mode', () => {
        const sealed = seal(
            [
                'services:',
                '  web:',
                '    image: acme/web:1',
                '    container_name: web',
                '    volumes:',
                '      - ./src:/app:ro',
                '      - data:/data',
                'volumes:',
                '  data: {}',
            ].join('\n')
        )
        const document = documentOf(sealed.text)
        const services = document.services as Record<
            string,
            Record<string, unknown>
        >
        const volumes = document.volumes as Record<string, unknown>
        expect(services.web?.container_name).toBeUndefined()
        expect(services.web?.volumes).toEqual([
            'deployer-web-app:/app:ro',
            'data:/data',
        ])
        expect(volumes['deployer-web-app']).toEqual({})
        expect(volumes.data).toEqual({})
        expect(sealed.convertedBindMounts).toBe(1)
    })

    it('converts the long bind syntax and keeps read_only', () => {
        const sealed = seal(
            [
                'services:',
                '  web:',
                '    image: acme/web:1',
                '    volumes:',
                '      - type: bind',
                '        source: ./config',
                '        target: /etc/app',
                '        read_only: true',
            ].join('\n')
        )
        const services = documentOf(sealed.text).services as Record<
            string,
            Record<string, unknown>
        >
        expect(services.web?.volumes).toEqual([
            {
                type: 'volume',
                source: 'deployer-web-etc-app',
                target: '/etc/app',
                read_only: true,
            },
        ])
    })

    it('adds the platform labels and refuses a file with no services', () => {
        const sealed = seal(
            'services:\n  web:\n    image: acme/web:1\n    labels:\n      keep: me'
        )
        const services = documentOf(sealed.text).services as Record<
            string,
            Record<string, unknown>
        >
        expect(services.web?.labels).toMatchObject({
            keep: 'me',
            'deployer.managed': 'true',
            'deployer.managed_by': 'compose_builder',
            'deployer.deployment_id': 'dep-1',
            'deployer.service_id': 'svc-1',
        })
        expect(() => seal('version: "3"')).toThrow(/no services/)
    })
})
