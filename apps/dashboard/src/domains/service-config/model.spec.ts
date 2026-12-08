import { describe, expect, it } from 'vitest'

import type { ServiceRuntimeDriftItem } from '@deployer/bff-contracts'

import {
    buildPlan,
    builderFields,
    changedSettings,
    checkManifest,
    collapseDiff,
    diffStats,
    driftCount,
    lineDiff,
    matchNodes,
    median,
    normalizeBuilder,
    parseDecimal,
    revisionDiffLines,
    runtimeDriftSummary,
    runtimeEnvironmentKeys,
    RUNTIME_DRIFT_KIND_LABEL,
    simulateScaling,
    summarizeChange,
    toManifest,
    toYaml,
    validateBuild,
    validateLimits,
    validateRuntime,
    type BuildConfig,
    type ClusterNode,
    type RuntimeConfig,
    type ServiceConfig,
    type ServiceIdentity,
} from './model'

const build: BuildConfig = {
    builder: 'dockerfile',
    rootDirectory: '',
    dockerfilePath: 'Dockerfile',
    installCommand: '',
    buildCommand: '',
    outputDirectory: '',
    buildArgs: [
        { id: 'a', key: 'NODE_ENV', value: 'production', secret: false },
    ],
    cache: true,
    watchPaths: ['apps/api/**'],
    autoDeploy: true,
    timeoutMinutes: 20,
    buildCpu: 2,
    buildMemoryMiB: 4096,
}

const runtime: RuntimeConfig = {
    replicas: 2,
    autoscale: {
        enabled: false,
        min: 1,
        max: 4,
        targetCpu: 70,
        scaleDownDelayMin: 5,
    },
    cpuLimit: 1,
    cpuReservation: 0.25,
    memoryLimitMiB: 512,
    memoryReservationMiB: 256,
    restartPolicy: 'on-failure',
    maxRetries: 5,
    startCommand: 'node dist/main.js',
    gracefulShutdownSeconds: 30,
    update: {
        strategy: 'rolling',
        maxSurge: 1,
        maxUnavailable: 0,
        rollbackOnFailedHealth: true,
    },
    constraints: [],
    volumes: [{ id: 'v', mountPath: '/data', sizeGiB: 10, node: null }],
}

const config: ServiceConfig = { build, runtime }
const identity: ServiceIdentity = {
    name: 'api',
    type: 'application',
    repository: 'https://git.example.com/acme/api.git',
    branch: 'main',
    image: null,
    port: 3000,
    builderId: 'dockerfile',
}

describe('lineDiff', () => {
    it('marks added and removed lines with numbers on the right side', () => {
        const diff = lineDiff('a\nb\nc\n', 'a\nB\nc\nd\n')
        expect(diff.map((line) => `${line.kind}:${line.text}`)).toEqual([
            'same:a',
            'del:b',
            'add:B',
            'same:c',
            'add:d',
        ])
        expect(diff[1]).toMatchObject({ oldNo: 2, newNo: null })
        expect(diff[2]).toMatchObject({ oldNo: null, newNo: 2 })
        expect(diffStats(diff)).toEqual({ added: 2, removed: 1 })
    })

    it('treats identical text as all unchanged and empty text as no lines', () => {
        expect(
            lineDiff('x\ny', 'x\ny').every((line) => line.kind === 'same')
        ).toBe(true)
        expect(lineDiff('', '')).toEqual([])
        expect(diffStats(lineDiff('', 'a\nb'))).toEqual({
            added: 2,
            removed: 0,
        })
    })

    it('folds long unchanged runs into a gap', () => {
        const before = Array.from(
            { length: 20 },
            (_, i) => `line ${String(i)}`
        ).join('\n')
        const after = before.replace('line 10', 'changed')
        const folded = collapseDiff(lineDiff(before, after), 2)
        const gaps = folded.filter((entry) => entry.kind === 'gap')
        expect(gaps).toHaveLength(2)
        expect(folded.some((entry) => entry.kind === 'add')).toBe(true)
    })
})

describe('toYaml and toManifest', () => {
    it('quotes strings that need it and writes nested lists', () => {
        const text = toYaml({
            name: 'api',
            cmd: 'node a.js',
            flag: true,
            items: [{ a: 1, b: 'x' }],
            none: [],
        })
        expect(text).toBe(
            'name: api\ncmd: "node a.js"\nflag: true\nitems:\n  - a: 1\n    b: x\nnone: []\n'
        )
    })

    it('never writes the value of a secret build argument', () => {
        const withSecret: ServiceConfig = {
            ...config,
            build: {
                ...build,
                buildArgs: [
                    {
                        id: 's',
                        key: 'NPM_TOKEN',
                        value: 'hunter2',
                        secret: true,
                    },
                ],
            },
        }
        const text = toManifest(identity, withSecret)
        expect(text).toContain('NPM_TOKEN')
        expect(text).not.toContain('hunter2')
    })

    it('is deterministic and reflects the config', () => {
        expect(toManifest(identity, config)).toBe(toManifest(identity, config))
        expect(toManifest(identity, config)).toContain('port: 3000')
        const scaled: ServiceConfig = {
            ...config,
            runtime: {
                ...runtime,
                autoscale: { ...runtime.autoscale, enabled: true },
            },
        }
        expect(toManifest(identity, scaled)).toContain('targetCpu: "70%"')
    })
})

describe('validateLimits', () => {
    it('accepts a limit at or above its reservation, or no limit', () => {
        expect(
            validateLimits({
                cpuLimit: 1,
                cpuReservation: 1,
                memoryLimitMiB: 512,
                memoryReservationMiB: 256,
            })
        ).toEqual({})
        expect(
            validateLimits({
                cpuLimit: null,
                cpuReservation: 2,
                memoryLimitMiB: null,
                memoryReservationMiB: 1024,
            })
        ).toEqual({})
    })

    it('rejects a limit below its reservation and says what to do', () => {
        const errors = validateLimits({
            cpuLimit: 0.5,
            cpuReservation: 1,
            memoryLimitMiB: 256,
            memoryReservationMiB: 512,
        })
        expect(errors.cpu).toContain('at least the reservation')
        expect(errors.memory).toContain('512 MiB')
    })

    it('rejects a limit of zero', () => {
        expect(
            validateLimits({
                cpuLimit: 0,
                cpuReservation: null,
                memoryLimitMiB: 0,
                memoryReservationMiB: null,
            })
        ).toMatchObject({
            cpu: expect.any(String) as string,
            memory: expect.any(String) as string,
        })
    })
})

describe('validateRuntime', () => {
    it('passes the sample config', () => {
        const errors = validateRuntime(runtime)
        expect(errors.update).toBeUndefined()
        expect(errors.cpu).toBeUndefined()
    })

    it('flags a rolling update that cannot move and duplicate mount paths', () => {
        const errors = validateRuntime({
            ...runtime,
            update: { ...runtime.update, maxSurge: 0, maxUnavailable: 0 },
            volumes: [
                { id: '1', mountPath: '/data', sizeGiB: 1, node: null },
                { id: '2', mountPath: '/data', sizeGiB: 1, node: null },
            ],
        })
        expect(errors.update).toBeDefined()
        expect(errors.volumes).toBeDefined()
    })

    it('requires max at least min when autoscaling', () => {
        const errors = validateRuntime({
            ...runtime,
            autoscale: { ...runtime.autoscale, enabled: true, min: 3, max: 2 },
        })
        expect(errors.autoscaleMax).toBeDefined()
    })
})

describe('simulateScaling', () => {
    const policy = {
        enabled: true,
        min: 1,
        max: 5,
        targetCpu: 50,
        scaleDownDelayMin: 3,
        replicas: 2,
    }

    it('scales up at once and stays within the bounds', () => {
        const { replicas } = simulateScaling([40, 40, 400, 400], policy)
        expect(replicas).toEqual([1, 1, 5, 5])
    })

    it('waits for the scale-down delay before removing replicas', () => {
        const { replicas } = simulateScaling([250, 50, 50, 50, 50], policy)
        expect(replicas).toEqual([5, 5, 5, 1, 1])
    })

    it('keeps a fixed count when autoscaling is off and reports cpu per replica', () => {
        const { replicas, cpu } = simulateScaling([100, 300], {
            ...policy,
            enabled: false,
        })
        expect(replicas).toEqual([2, 2])
        expect(cpu).toEqual([50, 100])
    })
})

describe('build plan and fields', () => {
    const source = {
        repository: 'https://git.example.com/a.git',
        branch: 'main',
        image: null,
    }

    it('lists clone, build and push for a Dockerfile build', () => {
        const steps = buildPlan(build, source)
        expect(steps.map((step) => step.id)).toEqual(['clone', 'build', 'push'])
        expect(steps[1]?.detail).toContain('-f Dockerfile')
    })

    it('hides secret build args and honours the cache switch', () => {
        const steps = buildPlan(
            {
                ...build,
                cache: false,
                buildArgs: [
                    { id: 's', key: 'TOKEN', value: 'x', secret: true },
                ],
            },
            source
        )
        expect(steps[1]?.detail).toContain('--no-cache')
        expect(steps[1]?.detail).toContain('TOKEN=***')
        expect(steps[1]?.detail).not.toContain('TOKEN=x')
    })

    it('plans install, build and package for a static site', () => {
        const steps = buildPlan(
            {
                ...build,
                builder: 'static',
                installCommand: 'npm ci',
                buildCommand: 'npm run build',
                outputDirectory: 'out',
            },
            source
        )
        expect(steps.map((step) => step.id)).toEqual([
            'clone',
            'install',
            'build',
            'package',
            'push',
        ])
    })

    it('only pulls for an image service', () => {
        const steps = buildPlan(build, {
            repository: null,
            branch: null,
            image: 'nginx:1.27',
        })
        expect(steps.map((step) => step.id)).toEqual(['pull', 'deploy'])
    })

    it('shows only the inputs a builder reads', () => {
        expect(builderFields('dockerfile').dockerfile).toBe(true)
        expect(builderFields('static').output).toBe(true)
        expect(builderFields('nixpacks').dockerfile).toBe(false)
    })

    it('maps builder ids loosely', () => {
        expect(normalizeBuilder('NIXPACKS')).toBe('nixpacks')
        expect(normalizeBuilder('railpack')).toBe('railpack')
        expect(builderFields('railpack').install).toBe(true)
        expect(normalizeBuilder('whatever')).toBe('dockerfile')
    })

    it('validates paths, timeout and argument names', () => {
        const errors = validateBuild({
            ...build,
            rootDirectory: '../up',
            timeoutMinutes: 0,
            buildArgs: [
                { id: '1', key: 'A', value: '', secret: false },
                { id: '2', key: 'A', value: '', secret: false },
                { id: '3', key: '1bad', value: '', secret: false },
            ],
        })
        expect(errors.fields.rootDirectory).toBeDefined()
        expect(errors.fields.timeoutMinutes).toBeDefined()
        expect(errors.args['1']).toBeUndefined()
        expect(errors.args['2']).toBe('This name is already used')
        expect(errors.args['3']).toBeDefined()
    })
})

describe('placement', () => {
    const nodes: ClusterNode[] = [
        { name: 'n1', labels: { zone: 'eu', disk: 'ssd' } },
        { name: 'n2', labels: { zone: 'us', disk: 'ssd' } },
        { name: 'n3', labels: { zone: 'eu' } },
    ]

    it('matches equality and inequality constraints together', () => {
        const constraints = [
            { id: '1', key: 'zone', op: 'equals' as const, value: 'eu' },
            { id: '2', key: 'disk', op: 'equals' as const, value: 'ssd' },
        ]
        expect(matchNodes(constraints, nodes).map((node) => node.name)).toEqual(
            ['n1']
        )
        expect(
            matchNodes(
                [{ id: '3', key: 'disk', op: 'not-equals', value: 'ssd' }],
                nodes
            ).map((node) => node.name)
        ).toEqual(['n3'])
    })

    it('ignores constraints without a label name', () => {
        expect(
            matchNodes([{ id: '1', key: ' ', op: 'equals', value: 'x' }], nodes)
        ).toHaveLength(3)
    })
})

describe('checkManifest', () => {
    it('accepts a generated manifest', () => {
        expect(checkManifest(toManifest(identity, config))).toBeNull()
    })

    it('says what is wrong with an empty, tabbed or versionless manifest', () => {
        expect(checkManifest('  \n')).toContain('empty')
        expect(checkManifest('version: 1\nbuild:\n\tcache: true\n')).toContain(
            'Line 3'
        )
        expect(checkManifest('service:\n  name: api\n')).toContain('version')
    })
})

describe('revision diffs', () => {
    it('turns field changes into del/add lines and withholds secrets', () => {
        const lines = revisionDiffLines([
            {
                path: 'runtime.replicas',
                kind: 'changed',
                redacted: false,
                before: 2,
                after: 3,
            },
            {
                path: 'env.TOKEN',
                kind: 'changed',
                redacted: true,
                before: 'x',
                after: 'y',
            },
            {
                path: 'domains',
                kind: 'added',
                redacted: false,
                before: null,
                after: ['a'],
            },
        ])
        expect(lines.map((line) => `${line.kind} ${line.text}`)).toEqual([
            'del runtime.replicas: 2',
            'add runtime.replicas: 3',
            'del env.TOKEN: (secret changed)',
            'add env.TOKEN: (secret changed)',
            'add domains: ["a"]',
        ])
    })
})

describe('summaries and numbers', () => {
    it('lists the settings that changed', () => {
        const next: ServiceConfig = {
            ...config,
            runtime: { ...runtime, replicas: 3, cpuLimit: 2 },
        }
        expect(changedSettings(config, next)).toEqual([
            'runtime.cpuLimit',
            'runtime.replicas',
        ])
        expect(summarizeChange(config, next)).toBe(
            'Changed CPU limit and replicas'
        )
        expect(summarizeChange(config, config)).toBe('No setting changed')
    })

    it('parses decimals and medians', () => {
        expect(parseDecimal('1.5')).toBe(1.5)
        expect(parseDecimal(' ')).toBeNull()
        expect(parseDecimal('abc')).toBe('invalid')
        expect(parseDecimal('-1')).toBe('invalid')
        expect(median([3, 1, 2])).toBe(2)
        expect(median([4, 1, 2, 3])).toBe(2.5)
        expect(median([])).toBeNull()
    })
})

describe('runtime drift', () => {
    function item(
        overrides: Partial<ServiceRuntimeDriftItem> &
            Pick<ServiceRuntimeDriftItem, 'kind' | 'setting'>
    ): ServiceRuntimeDriftItem {
        return {
            id: `${overrides.kind}:${overrides.setting}`,
            declared: 'saved',
            running: 'running',
            note: 'The running release received another value.',
            detectedAt: '2026-01-05T00:00:00.000Z',
            ...overrides,
        }
    }

    it('summarizes an empty item list as all zeros and no keys', () => {
        expect(runtimeDriftSummary([])).toEqual({
            total: 0,
            environment: 0,
            config: 0,
            image: 0,
        })
        expect(runtimeEnvironmentKeys([])).toEqual([])
    })

    it('turns an environment row into an applyable key', () => {
        const items = [item({ kind: 'environment', setting: 'API_TOKEN' })]
        expect(runtimeEnvironmentKeys(items)).toEqual(['API_TOKEN'])
        expect(runtimeDriftSummary(items)).toMatchObject({
            total: 1,
            environment: 1,
        })
    })

    it('does not treat a configuration row as an environment key', () => {
        const items = [item({ kind: 'config', setting: 'port' })]
        expect(runtimeEnvironmentKeys(items)).toEqual([])
        expect(runtimeDriftSummary(items).config).toBe(1)
    })

    it('counts image rows and labels each kind', () => {
        const items = [item({ kind: 'image', setting: 'image' })]
        expect(runtimeDriftSummary(items).image).toBe(1)
        expect(RUNTIME_DRIFT_KIND_LABEL.image).toBe('Image')
        expect(RUNTIME_DRIFT_KIND_LABEL.environment).toBe(
            'Environment variable'
        )
    })

    it('adds repository and runtime rows for a tab badge', () => {
        expect(driftCount(undefined)).toBe(0)
        expect(driftCount({ repository: [], runtime: { items: [] } })).toBe(0)
        expect(
            driftCount({
                repository: [{}],
                runtime: { items: [{}, {}] },
            })
        ).toBe(3)
    })
})
