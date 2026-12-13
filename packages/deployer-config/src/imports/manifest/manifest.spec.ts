import { describe, expect, it } from 'vitest'

import {
    importConfigToManifest,
    importDeployerConfig,
    IMPORT_VALUE_PLACEHOLDER,
} from '../index'

describe('import config to project manifest', () => {
    const result = importDeployerConfig(
        'render',
        `
services:
  - type: web
    name: web
    runtime: docker
    repo: https://github.com/acme/web
    branch: main
    dockerfilePath: Dockerfile
    healthCheckPath: /healthz
    envVars:
      - key: NODE_ENV
        value: production
      - key: API_TOKEN
        sync: false
    disks:
      - name: data
        mountPath: /data
        sizeGB: 2
  - type: worker
    name: worker
    runtime: node
    repo: https://github.com/acme/worker
  - type: static
    name: docs
    runtime: static
    repo: https://github.com/acme/docs
`
    )
    const manifest = importConfigToManifest(result.config)

    it('flattens groups and services into one project', () => {
        expect(manifest.apiVersion).toBe('deployer/v1')
        expect(manifest.kind).toBe('Project')
        expect(manifest.project.name).toBe('Render import')
        expect(manifest.groups.map((group) => group.name)).toEqual(['default'])
        expect(manifest.services.map((service) => service.name)).toEqual([
            'web',
            'worker',
            'docs',
        ])
        expect(manifest.services[1]?.type).toBe('worker')
    })

    it('maps git and image providers with required config fields', () => {
        const web = manifest.services[0]
        expect(web?.provider.id).toBe('github')
        expect(web?.provider.config).toMatchObject({
            sourceUrl: 'https://github.com/acme/web',
            branch: 'main',
            rootPath: '/',
            buildContext: '.',
            dockerfilePath: 'Dockerfile',
            autoSyncEnabled: true,
            authSecretRef: 'default',
            watchPaths: [],
        })
        expect(web?.builder).toEqual({
            id: 'manual',
            config: { strategy: 'rolling', builder: 'dockerfile' },
        })
        expect(web?.health).toEqual({ path: '/healthz' })
        expect(web?.resourceLimits).toEqual({ storage: '2g' })
        expect(manifest.services[2]?.builder).toEqual({
            id: 'static',
            config: { strategy: 'recreate' },
        })
    })

    it('turns placeholders into write-only sync:false entries', () => {
        expect(manifest.services[0]?.env).toEqual({
            NODE_ENV: 'production',
            API_TOKEN: { sync: false },
        })
        expect(
            JSON.stringify(manifest).includes(IMPORT_VALUE_PLACEHOLDER)
        ).toBe(false)
    })

    it('uses the container-registry provider for an image source', () => {
        const image = importDeployerConfig(
            'compose',
            `
services:
  db:
    image: postgres:16
`
        )
        const converted = importConfigToManifest(image.config)
        expect(converted.services[0]?.provider.id).toBe('container-registry')
        expect(converted.services[0]?.provider.config).toMatchObject({
            image: 'postgres:16',
            sourceUrl: 'postgres:16',
            authSecretRef: 'none',
        })
    })
})
