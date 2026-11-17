import { describe, expect, it } from 'vitest'

import {
    composeConfigRepository,
    configRepoPathName,
    parseConfigRepoFile,
} from './config-repo-documents'

const API = 'apiVersion: deployer/v1'

const org = `${API}
kind: Organization
name: acme
config:
  LOG_LEVEL: info
  REGION: eu
`

const project = (name: string) => `${API}
kind: Project
ownerEmail: owner@example.com
manifest:
  apiVersion: deployer/v1
  project:
    name: ${name}
    baseDomain: ${name}.example.com
  environments:
    - name: production
      kind: stable
  config:
    project:
      LOG_LEVEL: debug
  services: []
`

const service = (projectName: string, name: string) => `${API}
kind: Service
project: ${projectName}
service:
  name: ${name}
  provider: { id: github }
  builder: { id: manual }
  port: 3000
`

const files = (...entries: [string, string][]) =>
    entries.map(([path, content]) => ({ path, content }))

describe('config repository documents', () => {
    it('reads the resource name out of the layout path', () => {
        expect(configRepoPathName('projects/storefront/project.yaml')).toBe(
            'storefront'
        )
        expect(configRepoPathName('environments/production.yaml')).toBe(
            'production'
        )
    })

    it('refuses a document whose kind disagrees with its path', () => {
        const { error } = parseConfigRepoFile({
            path: 'projects/storefront/project.yaml',
            content: `${API}\nkind: Service\nproject: x\nservice:\n  name: x\n  provider: { id: github }\n  builder: { id: manual }\n`,
        })
        expect(error?.message).toContain('must declare kind "Project"')
    })

    it('composes service files into the project manifest and merges org config below the project level', () => {
        const composed = composeConfigRepository(
            files(
                ['org/acme.yaml', org],
                ['projects/storefront/project.yaml', project('storefront')],
                ['services/api/service.yaml', service('storefront', 'api')],
                [
                    'environments/production.yaml',
                    `${API}\nkind: Environment\nenvironment:\n  name: production\n  kind: stable\n`,
                ]
            )
        )

        expect(composed.errors).toEqual([])
        expect(composed.organization?.name).toBe('acme')
        const storefront = composed.projects[0]
        expect(storefront?.manifest.services.map((entry) => entry.name)).toEqual(
            ['api']
        )
        // The org file is the LOWEST level and the project's own map overrides
        // it; `mergeConfigLevels` (the manifest's rule) does the actual merge.
        expect(storefront?.manifest.config.organization).toEqual({
            LOG_LEVEL: 'info',
            REGION: 'eu',
        })
        expect(storefront?.manifest.config.project).toEqual({
            LOG_LEVEL: 'debug',
        })
        expect(storefront?.files).toEqual([
            'projects/storefront/project.yaml',
            'services/api/service.yaml',
            'org/acme.yaml',
        ])
    })

    it('refuses a service whose directory name and service name disagree', () => {
        const composed = composeConfigRepository(
            files(
                ['projects/storefront/project.yaml', project('storefront')],
                ['services/api/service.yaml', service('storefront', 'web')]
            )
        )
        expect(composed.projects[0]?.manifest.services).toEqual([])
        expect(composed.errors.map((error) => error.file)).toContain(
            'services/api/service.yaml'
        )
    })

    it('refuses a service that names a project no file declares', () => {
        const composed = composeConfigRepository(
            files(
                ['projects/storefront/project.yaml', project('storefront')],
                ['services/api/service.yaml', service('ghost', 'api')]
            )
        )
        expect(composed.errors[0]?.message).toContain('ghost')
    })
})
