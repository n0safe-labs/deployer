import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { parseDeployerConfig } from '../parse'

import {
    ConfigImportError,
    IMPORT_VALUE_PLACEHOLDER,
    importDeployerConfig,
    importedConfigPlan,
    type ConfigImportResult,
} from './index'

function fixture(name: string): string {
    return readFileSync(
        new URL(`./__fixtures__/${name}`, import.meta.url),
        'utf8'
    )
}

function service(
    result: ConfigImportResult,
    name: string
): NonNullable<
    ConfigImportResult['config']['projects'][0]
>['groups'][0]['services'][number] {
    for (const project of result.config.projects) {
        for (const group of project.groups) {
            for (const candidate of group.services) {
                if (candidate.name === name) return candidate
            }
        }
    }
    throw new Error(`service ${name} was not imported`)
}

function warningsOf(result: ConfigImportResult): string[] {
    return result.warnings.map((warning) => `${warning.code} ${warning.path}`)
}

describe('docker-compose importer', () => {
    const result = importDeployerConfig(
        'compose',
        fixture('compose-complete.yml')
    )

    it('maps services, images, ports, environment, healthchecks and resources', () => {
        expect(result.config.metadata.name).toBe('storefront')
        expect(result.config.projects[0]?.groups[0]?.name).toBe('storefront')
        expect(
            result.config.projects[0]?.groups[0]?.services.map(
                (candidate) => candidate.name
            )
        ).toEqual(['web', 'api', 'worker'])

        const web = service(result, 'web')
        expect(web.source).toEqual({
            type: 'image',
            image: 'ghcr.io/acme/web:2026.12',
        })
        expect(web.port).toBe(3000)
        expect(web.replicas).toBe(2)
        expect(web.resources).toEqual({
            cpu: '0.5',
            memory: '512m',
            reservations: { cpu: '0.25', memory: '256m' },
        })
        expect(web.healthCheck).toEqual({
            command: 'curl -fsS http://localhost:3000/healthz || exit 1',
            intervalSeconds: 30,
            timeoutSeconds: 5,
            retries: 3,
            startPeriodSeconds: 10,
        })
        expect(web.environmentVariables).toEqual([
            {
                key: 'APP_URL',
                value: 'https://shop.example.com',
                secret: false,
            },
            {
                key: 'SESSION_SECRET',
                value: IMPORT_VALUE_PLACEHOLDER,
                secret: true,
            },
            {
                key: 'DATABASE_URL',
                value: IMPORT_VALUE_PLACEHOLDER,
                secret: true,
            },
            {
                key: 'PUBLIC_BASE_URL',
                value: IMPORT_VALUE_PLACEHOLDER,
                secret: false,
            },
            { key: 'FEATURE_FLAGS', value: 'a,b', secret: false },
        ])

        const api = service(result, 'api')
        expect(api.source).toEqual({
            type: 'git',
            repository: 'https://github.com/acme/api.git',
            dockerfilePath: 'Dockerfile',
        })
        expect(api.builder).toBe('dockerfile')
        expect(api.port).toBe(4000)
        expect(api.replicas).toBe(3)
        expect(api.resources).toEqual({ memory: '256m' })
        expect(api.environmentVariables).toEqual([
            { key: 'NODE_ENV', value: 'production', secret: false },
            { key: 'LOG_LEVEL', value: 'info', secret: false },
        ])

        const worker = service(result, 'worker')
        expect(worker.replicas).toBe(1)
    })

    it('never writes secret values into the generated file', () => {
        expect(result.yaml).not.toContain('hunter2')
        expect(result.yaml).not.toContain('${DATABASE_URL}')
        expect(result.yaml).toContain(IMPORT_VALUE_PLACEHOLDER)
        expect(parseDeployerConfig(result.yaml).kind).toBe('DeployerConfig')
    })

    it('reports unsupported compose fields with a warning and a TODO', () => {
        const byCode = new Map(
            result.warnings.map((warning) => [warning.code, warning])
        )
        for (const code of [
            'compose/volume',
            'compose/depends-on',
            'compose/restart',
            'compose/unsupported-service-field',
            'compose/port-publish',
            'compose/build-field',
        ]) {
            const warning = byCode.get(code)
            expect(warning, `missing ${code}`).toBeDefined()
            expect(warning?.message).toContain('TODO:')
        }
    })

    it('keeps warning order stable and source-derived', () => {
        const again = importDeployerConfig(
            'compose',
            fixture('compose-complete.yml')
        )
        expect(warningsOf(result)).toEqual(warningsOf(again))
        expect(warningsOf(result)).toMatchSnapshot()
    })

    it('snapshots the generated YAML', () => {
        expect(result.yaml).toMatchSnapshot()
    })

    it('creates only create-plan entries', () => {
        const plan = importedConfigPlan(result)
        expect(plan.summary.update).toBe(0)
        expect(plan.summary.deleteCandidate).toBe(0)
        expect(plan.summary.blocked).toBe(0)
        expect(plan.summary.create).toBeGreaterThan(0)
    })
})

describe('docker-compose warnings', () => {
    it('warns about unknown, disabled and unrepresentable fields instead of dropping them', () => {
        const result = importDeployerConfig(
            'compose',
            fixture('compose-unknown.yml')
        )
        const codes = result.warnings.map((warning) => warning.code)
        expect(codes).toContain('compose/unsupported-top-level')
        expect(codes).toContain('compose/unsupported-service-field')
        expect(codes).toContain('compose/healthcheck-disabled')
        expect(codes).toContain('compose/unsupported-deploy-field')
        expect(codes).toContain('compose/build-context')
        expect(
            result.warnings.find(
                (warning) => warning.code === 'compose/build-context'
            )?.message
        ).toContain('TODO:')
        expect(
            result.warnings.some(
                (warning) => warning.path === '$.services.app.unknownField'
            )
        ).toBe(true)
        expect(
            result.warnings.some(
                (warning) => warning.path === '$.services.broken.build.context'
            )
        ).toBe(true)
        // `broken` has no representable source, so only `app` is imported.
        expect(
            result.config.projects[0]?.groups[0]?.services.map(
                (candidate) => candidate.name
            )
        ).toEqual(['app'])
    })

    it('rejects invalid input with a source path', () => {
        expect(() => importDeployerConfig('compose', 'services: []')).toThrow(
            ConfigImportError
        )
        try {
            importDeployerConfig('compose', 'services: []')
        } catch (error: unknown) {
            expect(error).toBeInstanceOf(ConfigImportError)
            expect((error as ConfigImportError).issues[0]?.path).toBe(
                '$.services'
            )
        }

        try {
            importDeployerConfig('compose', 'apiVersion: [\n')
        } catch (error: unknown) {
            expect(error).toBeInstanceOf(ConfigImportError)
            expect(
                (error as ConfigImportError).issues[0]?.line
            ).toBeGreaterThan(0)
        }
    })
})

describe('Coolify importer', () => {
    const result = importDeployerConfig(
        'coolify',
        fixture('coolify-export.json')
    )

    it('maps applications and databases where fields are present', () => {
        const web = service(result, 'web')
        expect(web.kind).toBe('application')
        expect(web.source).toEqual({
            type: 'git',
            repository: 'https://github.com/acme/web',
            branch: 'main',
        })
        expect(web.builder).toBe('nixpacks')
        expect(web.port).toBe(3000)
        expect(web.resources).toEqual({ cpu: '0.5', memory: '512m' })
        expect(web.healthCheck).toEqual({
            path: '/healthz',
            port: 3000,
            intervalSeconds: 30,
            timeoutSeconds: 5,
            retries: 3,
        })
        expect(
            web.environmentVariables?.map((variable) => variable.key)
        ).toEqual(['APP_URL', 'STRIPE_KEY', 'BUILD_FLAG'])
        expect(
            web.environmentVariables?.find(
                (variable) => variable.key === 'STRIPE_KEY'
            )
        ).toEqual({
            key: 'STRIPE_KEY',
            value: IMPORT_VALUE_PLACEHOLDER,
            secret: true,
        })
        expect(web.description).toBe('Storefront')

        const api = service(result, 'api')
        expect(api.source).toEqual({
            type: 'image',
            image: 'ghcr.io/acme/api:1.2.3',
        })
        expect(api.port).toBe(4000)

        const db = service(result, 'db')
        expect(db.kind).toBe('database')
        expect(db.source).toEqual({ type: 'image', image: 'postgres:16' })
        expect(db.port).toBeUndefined()
        expect(
            result.warnings.some(
                (warning) => warning.path === '$.postgresqls[0].public_port'
            )
        ).toBe(true)
    })

    it('redacts secrets and reports unknown fields with paths', () => {
        expect(result.yaml).not.toContain('sk_live_should_not_leak')
        expect(result.yaml).not.toContain('postgres-password-should-not-leak')
        expect(result.yaml).not.toContain('PREVIEW_ONLY')
        expect(result.yaml).toContain('BUILD_FLAG')
        expect(result.needsValue.map((entry) => entry.key)).toContain(
            'STRIPE_KEY'
        )
        expect(
            result.warnings.some(
                (warning) => warning.path === '$.applications[0].unknown_field'
            )
        ).toBe(true)
        expect(
            result.warnings.some(
                (warning) => warning.code === 'coolify/database-password'
            )
        ).toBe(true)
    })

    it('snapshots the generated YAML', () => {
        expect(result.yaml).toMatchSnapshot()
    })

    it('rejects a JSON document with nothing to import', () => {
        expect(() => importDeployerConfig('coolify', '{}')).toThrow(
            ConfigImportError
        )
        expect(() => importDeployerConfig('coolify', 'not json')).toThrow(
            ConfigImportError
        )
    })
})

describe('Dokploy importer', () => {
    const result = importDeployerConfig(
        'dokploy',
        fixture('dokploy-export.json')
    )

    it('maps applications and databases where fields are present', () => {
        const web = service(result, 'web')
        expect(web.source).toEqual({
            type: 'git',
            repository: 'https://github.com/acme/web',
            branch: 'main',
        })
        expect(web.builder).toBe('nixpacks')
        expect(web.port).toBe(3000)
        expect(web.replicas).toBe(2)
        expect(web.resources).toEqual({ cpu: '0.5', memory: '512m' })
        expect(web.healthCheck).toEqual({
            command: 'wget -qO- http://localhost:3000/healthz',
            intervalSeconds: 30,
            timeoutSeconds: 5,
            retries: 3,
            startPeriodSeconds: 10,
        })
        expect(
            web.environmentVariables?.find(
                (variable) => variable.key === 'API_TOKEN'
            )
        ).toEqual({
            key: 'API_TOKEN',
            value: IMPORT_VALUE_PLACEHOLDER,
            secret: true,
        })
        expect(
            web.environmentVariables?.find(
                (variable) => variable.key === 'EMPTY'
            )
        ).toEqual({ key: 'EMPTY', value: '', secret: false })

        const api = service(result, 'api')
        expect(api.source).toEqual({
            type: 'image',
            image: 'ghcr.io/acme/api:1.2.3',
        })

        const db = service(result, 'db')
        expect(db.kind).toBe('database')
        expect(db.source).toEqual({ type: 'image', image: 'postgres:16' })
    })

    it('never imports plaintext credentials and warns about compose stacks', () => {
        expect(result.yaml).not.toContain('dok-secret-should-not-leak')
        expect(result.yaml).not.toContain('dok-password-should-not-leak')
        expect(result.needsValue.map((entry) => entry.key)).toContain(
            'API_TOKEN'
        )
        expect(
            result.warnings.some(
                (warning) => warning.code === 'dokploy/database-password'
            )
        ).toBe(true)
        expect(
            result.warnings.some(
                (warning) => warning.code === 'dokploy/compose-stack'
            )
        ).toBe(true)
        expect(
            result.warnings.some(
                (warning) => warning.path === '$.applications[0].unknownField'
            )
        ).toBe(true)
    })

    it('snapshots the generated YAML', () => {
        expect(result.yaml).toMatchSnapshot()
    })

    it('rejects invalid JSON and an empty export', () => {
        expect(() => importDeployerConfig('dokploy', 'not json')).toThrow(
            ConfigImportError
        )
        expect(() => importDeployerConfig('dokploy', '{}')).toThrow(
            ConfigImportError
        )
    })
})
