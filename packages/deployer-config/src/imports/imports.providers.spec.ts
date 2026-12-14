import { describe, expect, it } from 'vitest'

import { parseDeployerConfig } from '../parse'

import { planImportApply } from './apply-plan/apply-plan'

import {
    IMPORT_VALUE_PLACEHOLDER,
    detectImportSource,
    importDeployerConfig,
    importHerokuAppJson,
    importRenderYaml,
    importVercelConfig,
    importFlyConfig,
    renderDeployerConfigYaml,
    type ConfigImportDraft,
} from './index'

function service(
    result: { config: ConfigImportDraft['config'] },
    name: string
) {
    for (const project of result.config.projects) {
        for (const group of project.groups) {
            for (const candidate of group.services) {
                if (candidate.name === name) return candidate
            }
        }
    }
    throw new Error(`service ${name} was not imported`)
}

describe('Heroku app.json importer', () => {
    const heroku = `{
  "name": "acme-store",
  "description": "Storefront",
  "repository": "https://github.com/acme/store",
  "keywords": ["shop"],
  "stack": "heroku-22",
  "buildpacks": [{ "url": "https://github.com/heroku/heroku-buildpack-nodejs" }],
  "formation": {
    "web": { "quantity": 2, "size": "standard-2x" },
    "worker": { "quantity": 1, "size": "standard-1x" }
  },
  "env": {
    "NODE_ENV": "production",
    "SESSION_SECRET": { "value": "should-not-leak" },
    "DATABASE_URL": { "description": "database" },
    "PORT": { "value": "3000" }
  },
  "addons": ["heroku-postgresql:standard-0"],
  "scripts": { "postdeploy": "npm run db:migrate" },
  "environments": { "staging": { "env": { "NODE_ENV": "staging" } } }
}`

    const result = importHerokuAppJson(heroku)

    it('maps formation, buildpacks, env and port', () => {
        const web = service(result, 'acme-store')
        expect(web.kind).toBe('application')
        expect(web.source).toEqual({
            type: 'git',
            repository: 'https://github.com/acme/store',
        })
        expect(web.builder).toBe('buildpack')
        expect(web.replicas).toBe(2)
        expect(web.port).toBe(3000)
        expect(web.resources).toEqual({ memory: '1g' })
        expect(web.environmentVariables).toEqual([
            { key: 'NODE_ENV', value: 'production', secret: false },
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
        ])
        expect(
            parseDeployerConfig(renderDeployerConfigYaml(result.config)).kind
        ).toBe('DeployerConfig')
    })

    it('warns for add-ons, scripts, environments and extra processes', () => {
        const codes = result.warnings.map((warning) => warning.code)
        expect(codes).toContain('heroku/addon')
        expect(codes).toContain('heroku/script')
        expect(codes).toContain('heroku/environment')
        expect(codes).toContain('heroku/formation-worker')
        expect(codes).toContain('heroku/keywords')
        expect(
            result.warnings.some((warning) => warning.message.includes('TODO:'))
        ).toBe(true)
    })

    it('never serializes a secret value', () => {
        expect(JSON.stringify(result.config)).not.toContain('should-not-leak')
        expect(result.needsValue.map((entry) => entry.key)).toContain(
            'SESSION_SECRET'
        )
    })
})

describe('Render render.yaml importer', () => {
    const render = `
services:
  - type: web
    name: web
    runtime: node
    repo: https://github.com/acme/web
    branch: main
    plan: starter
    region: oregon
    buildCommand: npm ci
    startCommand: npm start
    healthCheckPath: /healthz
    autoDeploy: true
    numInstances: 2
    envVars:
      - key: NODE_ENV
        value: production
      - key: API_TOKEN
        sync: false
      - key: SHARED
        fromGroup: shared
      - key: DATABASE_URL
        fromDatabase:
          name: db
          property: connectionString
    disks:
      - name: data
        mountPath: /var/data
        sizeGB: 5
  - type: worker
    name: worker
    runtime: node
    repo: https://github.com/acme/worker
  - type: cron
    name: nightly
    runtime: node
    repo: https://github.com/acme/cron
    schedule: "0 0 * * *"
  - type: static
    name: docs
    runtime: static
    repo: https://github.com/acme/docs
    routes:
      - type: rewrite
        source: /a
        destination: /b
databases:
  - name: db
    databaseName: store
    plan: basic-256mb
envVarGroups:
  - name: shared
    envVars:
      - key: SHARED
        value: yes
      - key: GROUP_SECRET
        sync: false
`
    const result = importRenderYaml(render)

    it('maps services, env groups, disks and healthchecks', () => {
        const web = service(result, 'web')
        expect(web.kind).toBe('application')
        expect(web.source).toEqual({
            type: 'git',
            repository: 'https://github.com/acme/web',
            branch: 'main',
        })
        expect(web.builder).toBe('auto')
        expect(web.replicas).toBe(2)
        expect(web.healthCheck).toEqual({ path: '/healthz' })
        expect(web.resources).toEqual({ storage: '5g' })
        expect(web.environmentVariables).toEqual([
            { key: 'NODE_ENV', value: 'production', secret: false },
            {
                key: 'API_TOKEN',
                value: IMPORT_VALUE_PLACEHOLDER,
                secret: true,
            },
            { key: 'SHARED', value: 'yes', secret: false },
            {
                key: 'DATABASE_URL',
                value: IMPORT_VALUE_PLACEHOLDER,
                secret: true,
            },
        ])
        expect(service(result, 'worker').kind).toBe('worker')
        expect(service(result, 'docs').builder).toBe('static')
        expect(
            parseDeployerConfig(renderDeployerConfigYaml(result.config)).kind
        ).toBe('DeployerConfig')
    })

    it('warns and skips cron, databases and unsupported fields', () => {
        const codes = result.warnings.map((warning) => warning.code)
        expect(codes).toContain('render/cron')
        expect(codes).toContain('render/database')
        expect(codes).toContain('render/volume-mount')
        expect(codes).toContain('render/route')
        expect(codes).toContain('render/command')
        expect(codes).toContain('render/auto-deploy')
        expect(codes).toContain('render/placement')
        expect(
            result.config.projects[0]?.groups[0]?.services.map(
                (candidate) => candidate.name
            )
        ).toEqual(['web', 'worker', 'docs'])
    })

    it('never serializes a secret value', () => {
        expect(JSON.stringify(result.config)).not.toContain('GROUP_SECRET')
        expect(result.needsValue.map((entry) => entry.key)).toEqual(
            expect.arrayContaining(['API_TOKEN', 'DATABASE_URL'])
        )
    })
})

describe('Vercel vercel.json importer', () => {
    const vercel = `{
  "framework": "nextjs",
  "buildCommand": "next build",
  "outputDirectory": ".next",
  "installCommand": "npm ci",
  "regions": ["iad1"],
  "rewrites": [{ "source": "/a", "destination": "/b" }],
  "headers": [{ "source": "/api/(.*)", "headers": [{ "key": "X-Test", "value": "1" }] }],
  "crons": [{ "path": "/api/cron", "schedule": "0 * * * *" }],
  "env": {
    "NODE_ENV": "production",
    "API_TOKEN": "should-not-leak"
  }
}`

    it('maps one service when a repository is supplied', () => {
        const result = importVercelConfig(vercel, {
            repository: 'https://github.com/acme/site',
        })
        const web = service(result, 'Vercel import')
        expect(web.source).toEqual({
            type: 'git',
            repository: 'https://github.com/acme/site',
        })
        expect(web.builder).toBe('auto')
        expect(web.environmentVariables).toEqual([
            { key: 'NODE_ENV', value: 'production', secret: false },
            {
                key: 'API_TOKEN',
                value: IMPORT_VALUE_PLACEHOLDER,
                secret: true,
            },
        ])
        const codes = result.warnings.map((warning) => warning.code)
        expect(codes).toContain('vercel/build-setting')
        expect(codes).toContain('vercel/region')
        expect(codes).toContain('vercel/route')
        expect(codes).toContain('vercel/cron')
        expect(JSON.stringify(result.config)).not.toContain('should-not-leak')
        expect(
            parseDeployerConfig(renderDeployerConfigYaml(result.config)).kind
        ).toBe('DeployerConfig')
    })

    it('warns and creates no service when vercel.json has no repository', () => {
        const result = importVercelConfig('{ "framework": "vite" }')
        expect(result.config.projects[0]?.groups[0]?.services).toEqual([])
        expect(
            result.warnings.some(
                (warning) => warning.code === 'vercel/repository'
            )
        ).toBe(true)
    })

    it('maps static frameworks to the static builder and warns on unknown ones', () => {
        const staticResult = importVercelConfig('{ "framework": "vite" }', {
            repository: 'https://github.com/acme/docs',
        })
        expect(service(staticResult, 'Vercel import').builder).toBe('static')
        const unknown = importVercelConfig('{ "framework": "mystery" }', {
            repository: 'https://github.com/acme/app',
        })
        expect(
            unknown.warnings.some(
                (warning) => warning.code === 'vercel/framework'
            )
        ).toBe(true)
    })
})

describe('Fly fly.toml importer', () => {
    const fly = `
app = "acme-api"
primary_region = "iad"
kill_signal = "SIGINT"

[build]
  dockerfile = "Dockerfile"

[env]
  NODE_ENV = "production"
  API_TOKEN = "should-not-leak"

[[services]]
  internal_port = 8080
  protocol = "tcp"
  force_https = true

[[services.ports]]
  port = 80

[[mounts]]
  source = "data"
  destination = "/data"

[vm]
  memory_mb = 512
  cpus = 2

[[checks]]
  type = "http"
  path = "/healthz"
  interval = "10s"
  timeout = "2s"
  grace_period = "5s"

[processes]
  web = "npm start"

[deploy]
  strategy = "rolling"
`
    const result = importFlyConfig(fly, {
        repository: 'https://github.com/acme/api',
    })

    it('maps the app, build, port, vm and healthchecks', () => {
        const api = service(result, 'acme-api')
        expect(api.source).toEqual({
            type: 'git',
            repository: 'https://github.com/acme/api',
            dockerfilePath: 'Dockerfile',
        })
        expect(api.builder).toBe('dockerfile')
        expect(api.port).toBe(8080)
        expect(api.resources).toEqual({ memory: '512m', cpu: '2' })
        expect(api.healthCheck).toEqual({
            path: '/healthz',
            intervalSeconds: 10,
            timeoutSeconds: 2,
            startPeriodSeconds: 5,
        })
        expect(api.environmentVariables).toEqual([
            { key: 'NODE_ENV', value: 'production', secret: false },
            {
                key: 'API_TOKEN',
                value: IMPORT_VALUE_PLACEHOLDER,
                secret: true,
            },
        ])
        expect(
            parseDeployerConfig(renderDeployerConfigYaml(result.config)).kind
        ).toBe('DeployerConfig')
    })

    it('warns for unsupported Fly sections and values', () => {
        const codes = result.warnings.map((warning) => warning.code)
        expect(codes).toContain('fly/region')
        expect(codes).toContain('fly/force-https')
        expect(codes).toContain('fly/port-publish')
        expect(codes).toContain('fly/volume')
        expect(codes).toContain('fly/process')
        expect(codes).toContain('fly/deploy')
        expect(codes).toContain('fly/setting')
        expect(JSON.stringify(result.config)).not.toContain('should-not-leak')
    })
})

describe('import source detection', () => {
    it('uses filenames and content heuristics', () => {
        expect(detectImportSource('render.yaml', 'services: []')).toBe('render')
        expect(detectImportSource('fly.toml', 'app = "x"')).toBe('fly')
        expect(detectImportSource('config', '[build]\n  image = "x"')).toBe(
            'fly'
        )
        expect(detectImportSource('vercel.json', '{}')).toBe('vercel')
        expect(detectImportSource('app.json', '{}')).toBe('heroku')
        expect(
            detectImportSource(
                'compose.yml',
                'services:\n  web:\n    image: nginx'
            )
        ).toBe('compose')
        expect(
            detectImportSource(
                'coolify-export.json',
                JSON.stringify({ applications: [{ build_pack: 'nixpacks' }] })
            )
        ).toBe('coolify')
        expect(
            detectImportSource(
                'export.json',
                JSON.stringify({ applications: [{ buildType: 'nixpacks' }] })
            )
        ).toBe('dokploy')
    })

    it('returns null when the content is ambiguous', () => {
        expect(detectImportSource('config.yaml', 'name: x')).toBeNull()
        expect(detectImportSource('export.json', '{}')).toBeNull()
        expect(detectImportSource('config.txt', 'hello')).toBeNull()
    })
})

describe('import dispatcher', () => {
    it('routes every new source through the same validated renderer', () => {
        const heroku = importDeployerConfig(
            'heroku',
            '{"name":"x","repository":"https://github.com/a/b","formation":{"web":{"quantity":1}}}'
        )
        expect(heroku.source).toBe('heroku')
        expect(parseDeployerConfig(heroku.yaml).kind).toBe('DeployerConfig')

        const fly = importDeployerConfig(
            'fly',
            'app = "x"\n[build]\nimage = "nginx:1"\n'
        )
        expect(fly.source).toBe('fly')
        expect(parseDeployerConfig(fly.yaml).kind).toBe('DeployerConfig')
    })

    it('builds a cutover/rollback plan for every import', () => {
        const result = importDeployerConfig(
            'heroku',
            '{"name":"x","repository":"https://github.com/a/b","formation":{"web":{"quantity":1}}}'
        )
        const plan = planImportApply(result)
        expect(plan.summary.create).toBeGreaterThan(0)
        expect(plan.cutover.statement).toContain(
            'old provider stays live until the new services are healthy'
        )
        expect(plan.rollback.strategy).toBe('manual-cleanup')
    })
})
