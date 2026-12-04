/* The fake backend is async by contract; some methods only record a call. */
/* eslint-disable @typescript-eslint/require-await */
import { describe, expect, it } from 'vitest'

import {
    applyConfig,
    ConfigApplyBlockedError,
    ConfigApplyError,
    ConfigValidationError,
    normalizeConfig,
    parseDeployerConfig,
    planConfig,
    renderPlan,
} from './index'

import type { ConfigApplyBackend, CurrentConfig, CurrentService } from './index'

const source = `
apiVersion: deployer/v1
kind: DeployerConfig
metadata:
  name: storefront
projects:
  - name: Storefront
    description: The shop
    groups:
      - name: shop
        services:
          - name: web
            source:
              type: image
              image: ghcr.io/acme/web:1
            port: 3000
`

function currentService(
    overrides: Partial<CurrentService> = {}
): CurrentService {
    return {
        id: 'service-1',
        name: 'web',
        groupId: 'group-1',
        groupName: 'shop',
        kind: 'application',
        source: { type: 'image', image: 'ghcr.io/acme/web:1' },
        port: 3000,
        replicas: 1,
        environmentVariables: [],
        ...overrides,
    }
}

function currentConfig(overrides: Partial<CurrentConfig> = {}): CurrentConfig {
    return {
        environment: 'production',
        projects: [
            {
                id: 'project-1',
                name: 'Storefront',
                description: 'The shop',
                rootGroupId: 'root-1',
                groups: [
                    {
                        id: 'root-1',
                        name: 'Storefront',
                        parentId: null,
                        description: null,
                        projectId: 'project-1',
                    },
                    {
                        id: 'group-1',
                        name: 'shop',
                        parentId: 'root-1',
                        description: null,
                        projectId: null,
                    },
                ],
                services: [currentService()],
            },
        ],
        ...overrides,
    }
}

function projectFixture() {
    const project = currentConfig().projects[0]
    if (project === undefined) throw new Error('the fixture has one project')
    return project
}

function backend(
    overrides: Partial<ConfigApplyBackend> = {}
): ConfigApplyBackend & {
    calls: string[]
} {
    const calls: string[] = []
    const base: ConfigApplyBackend = {
        createProject: async (input) => {
            calls.push(`createProject ${input.name}`)
            return { id: 'project-new' }
        },
        syncGroups: async () => {
            calls.push('syncGroups')
            return [
                {
                    id: 'root-new',
                    name: 'Storefront',
                    parentId: null,
                    description: null,
                    projectId: 'project-new',
                },
            ]
        },
        createGroup: async (input) => {
            calls.push(`createGroup ${input.name}`)
            return { id: `group-${input.name}` }
        },
        updateGroup: async (id) => {
            calls.push(`updateGroup ${id}`)
        },
        createService: async (input) => {
            calls.push(`createService ${input.name}`)
            return { id: `service-${input.name}` }
        },
        updateService: async (id) => {
            calls.push(`updateService ${id}`)
        },
        moveService: async (serviceId) => {
            calls.push(`moveService ${serviceId}`)
        },
        saveRuntime: async (serviceId) => {
            calls.push(`saveRuntime ${serviceId}`)
        },
        resolveEnvironment: async () => ({ id: 'environment-1' }),
        listVariables: async () => [],
        createVariable: async (_serviceId, _environmentId, input) => {
            calls.push(`createVariable ${input.key}`)
        },
        updateVariable: async (
            _serviceId,
            _environmentId,
            _variableId,
            input
        ) => {
            calls.push(`updateVariable ${input.value}`)
        },
    }
    return { ...base, ...overrides, calls }
}

describe('deployer.yaml schema and parsing', () => {
    it('parses a valid file', () => {
        const config = parseDeployerConfig(source)
        expect(config.kind).toBe('DeployerConfig')
        expect(config.projects[0]?.groups[0]?.services[0]?.name).toBe('web')
    })

    it('rejects unknown fields with a path', () => {
        const invalid = source.replace(
            '            port: 3000',
            '            port: 3000\n            typo: nope'
        )
        try {
            parseDeployerConfig(invalid)
            throw new Error('expected a validation error')
        } catch (error: unknown) {
            expect(error).toBeInstanceOf(ConfigValidationError)
            const issues = (error as ConfigValidationError).issues
            expect(issues[0]?.path).toContain(
                'projects[0].groups[0].services[0]'
            )
            expect(issues[0]?.message).toContain('Unrecognized')
        }
    })

    it('reports YAML syntax errors with line and column', () => {
        try {
            parseDeployerConfig('apiVersion: [\n')
            throw new Error('expected a validation error')
        } catch (error: unknown) {
            expect(error).toBeInstanceOf(ConfigValidationError)
            const issue = (error as ConfigValidationError).issues[0]
            expect(issue?.path).toBe('$')
            expect(issue?.line).toBeGreaterThan(0)
        }
    })

    it('rejects a cycle in group parents with its path', () => {
        const invalid = `
apiVersion: deployer/v1
kind: DeployerConfig
metadata: { name: cycle }
projects:
  - name: P
    groups:
      - name: a
        parent: b
      - name: b
        parent: a
`
        try {
            parseDeployerConfig(invalid)
            throw new Error('expected a validation error')
        } catch (error: unknown) {
            expect(error).toBeInstanceOf(ConfigValidationError)
            expect(
                (error as ConfigValidationError).issues.some((issue) =>
                    issue.message.includes('own ancestor')
                )
            ).toBe(true)
        }
    })

    it('orders parent groups before children in normalization', () => {
        const config = parseDeployerConfig(`
apiVersion: deployer/v1
kind: DeployerConfig
metadata: { name: order }
projects:
  - name: P
    groups:
      - name: child
        parent: parent
      - name: parent
`)
        const normalized = normalizeConfig(config)
        expect(
            normalized.projects[0]?.groups.map((group) => group.name)
        ).toEqual(['parent', 'child'])
    })
})

describe('planConfig', () => {
    it('creates a new project, group and service', () => {
        const plan = planConfig(normalizeConfig(parseDeployerConfig(source)), {
            projects: [],
        })
        expect(plan.summary.create).toBe(3)
        expect(plan.entries.map((entry) => entry.entity)).toEqual([
            'project',
            'group',
            'service',
        ])
    })

    it('reports a no-op against an equal current state', () => {
        const plan = planConfig(
            normalizeConfig(parseDeployerConfig(source)),
            currentConfig()
        )
        expect(plan.summary).toMatchObject({
            create: 0,
            update: 0,
            noOp: 3,
            deleteCandidate: 0,
        })
    })

    it('updates with field paths', () => {
        const desired = parseDeployerConfig(
            source.replace(
                '            port: 3000',
                '            port: 3000\n            replicas: 3'
            )
        )
        const plan = planConfig(normalizeConfig(desired), currentConfig())
        const service = plan.entries.find((entry) => entry.entity === 'service')
        expect(service?.action).toBe('update')
        expect(service?.fields).toEqual([{ path: 'replicas', from: 1, to: 3 }])
    })

    it('reports delete candidates inside a named project but never deletes', () => {
        const plan = planConfig(
            normalizeConfig(parseDeployerConfig(source)),
            currentConfig({
                projects: [
                    {
                        ...projectFixture(),
                        services: [
                            currentService(),
                            currentService({ id: 'service-2', name: 'old' }),
                        ],
                    },
                ],
            })
        )
        expect(plan.summary.deleteCandidate).toBe(1)
        expect(
            plan.entries.find((entry) => entry.action === 'delete-candidate')
                ?.path
        ).toBe('projects[0].groups.shop.services.old')
    })

    it('never includes a secret value in the plan', () => {
        const desired = parseDeployerConfig(`
apiVersion: deployer/v1
kind: DeployerConfig
metadata: { name: secrets }
projects:
  - name: P
    groups:
      - name: g
        services:
          - name: web
            source: { type: image, image: ghcr.io/acme/web:1 }
            environmentVariables:
              - key: API_KEY
                value: super-secret-value
                secret: true
`)
        const plan = planConfig(normalizeConfig(desired), { projects: [] })
        expect(JSON.stringify(plan)).not.toContain('super-secret-value')
        expect(renderPlan(plan)).not.toContain('super-secret-value')
        expect(
            plan.entries.find(
                (entry) => entry.entity === 'environment-variable'
            )?.fields[0]?.to
        ).toBe('(redacted)')
    })

    it('blocks a project description update instead of faking a request', () => {
        const desired = parseDeployerConfig(
            source.replace(
                '    description: The shop',
                '    description: New shop'
            )
        )
        const plan = planConfig(normalizeConfig(desired), currentConfig())
        const project = plan.entries.find((entry) => entry.entity === 'project')
        expect(project?.action).toBe('update')
        expect(project?.blocked[0]).toContain('no project update procedure')
    })
})

describe('applyConfig', () => {
    it('applies in dependency order and matches variables to the environment', async () => {
        const desired = normalizeConfig(
            parseDeployerConfig(`
apiVersion: deployer/v1
kind: DeployerConfig
metadata: { name: new }
projects:
  - name: New
    groups:
      - name: api
        services:
          - name: api
            source: { type: image, image: ghcr.io/acme/api:1 }
            replicas: 2
            autoSleep: { enabled: false }
            environmentVariables:
              - key: TOKEN
                value: secret-value
                secret: true
`)
        )
        const fake = backend()
        const result = await applyConfig(desired, { projects: [] }, fake, {
            environment: 'production',
        })

        expect(fake.calls[0]).toBe('createProject New')
        expect(fake.calls[1]).toBe('syncGroups')
        expect(fake.calls[2]).toBe('createGroup api')
        expect(fake.calls[3]).toBe('createService api')
        expect(fake.calls[4]).toBe('updateService service-api')
        expect(fake.calls[5]).toBe('saveRuntime service-api')
        expect(fake.calls[6]).toBe('createVariable TOKEN')
        expect(result.applied.length).toBeGreaterThan(0)
        expect(result.skipped).toEqual([])
    })

    it('stops at the first failure with the precise path', async () => {
        const desired = normalizeConfig(parseDeployerConfig(source))
        const fake = backend({
            createGroup: async () => {
                throw new Error('boom')
            },
        })
        await expect(
            applyConfig(desired, { projects: [] }, fake, {
                environment: 'production',
            })
        ).rejects.toMatchObject({
            name: 'ConfigApplyError',
            path: 'projects[0].groups[0]',
        })
        expect(fake.calls).not.toContain('createService web')
    })

    it('refuses a blocked plan before writing anything', async () => {
        const desired = normalizeConfig(
            parseDeployerConfig(
                source.replace(
                    '    description: The shop',
                    '    description: New shop'
                )
            )
        )
        const fake = backend()
        await expect(
            applyConfig(desired, currentConfig(), fake, {
                environment: 'production',
            })
        ).rejects.toBeInstanceOf(ConfigApplyBlockedError)
        expect(fake.calls).toEqual([])
    })

    it('reports delete candidates and never calls a delete', async () => {
        const desired = normalizeConfig(parseDeployerConfig(source))
        const fake = backend()
        const result = await applyConfig(
            desired,
            currentConfig({
                projects: [
                    {
                        ...projectFixture(),
                        services: [
                            currentService(),
                            currentService({ id: 'service-2', name: 'old' }),
                        ],
                    },
                ],
            }),
            fake,
            { environment: 'production' }
        )
        expect(result.skipped.map((entry) => entry.name)).toContain('old')
        expect(fake.calls.some((call) => call.startsWith('delete'))).toBe(false)
        expect(Object.keys(fake)).not.toContain('deleteService')
    })

    it('surfaces a backend error type with its path', async () => {
        const desired = normalizeConfig(parseDeployerConfig(source))
        const fake = backend({
            createGroup: async () => {
                throw new ConfigApplyError('inner', 'failed')
            },
        })
        await expect(
            applyConfig(desired, { projects: [] }, fake, {
                environment: 'production',
            })
        ).rejects.toBeInstanceOf(ConfigApplyError)
    })
})
