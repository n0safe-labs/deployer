import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { checkBuildStandard } from '../check-build-standard'

const roots: string[] = []

function fixture(files: Record<string, string>): string {
    const root = mkdtempSync(join(tmpdir(), 'build-standard-'))
    roots.push(root)
    for (const [path, body] of Object.entries(files)) {
        const file = join(root, path)
        mkdirSync(dirname(file), { recursive: true })
        writeFileSync(file, body)
    }
    return root
}

const tierManifest = JSON.stringify({
    name: '@deployer/svc-health',
    scripts: { build: 'bun --bun pkg-build' },
    devDependencies: { '@n0safe-labs/pkg-build': '^1.0.3' },
})

afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('check-build-standard', () => {
    it('accepts a standardized tier workspace', () => {
        const root = fixture({
            'apps/api/tier/health/package.json': tierManifest,
            'apps/api/tier/health/pkg-build.config.ts': 'export default {}',
            'apps/api/tier/health/tsconfig.json': '{"include":["src/**/*.ts","pkg-build.config.ts"]}',
            'sdks/go/go.mod': 'module example.com/sdk\n',
            'sdks/python/pyproject.toml': '[project]\nname = "sdk"\n',
            'sdks/python/deployer_runtime/py.typed': '',
        })
        expect(checkBuildStandard(root)).toEqual([])
    })

    it('rejects a tier whose build is only type-check', () => {
        const root = fixture({
            'apps/api/tier/health/package.json': JSON.stringify({
                name: '@deployer/svc-health',
                scripts: { build: 'bun --bun run type-check' },
                devDependencies: { '@n0safe-labs/pkg-build': '^1.0.3' },
            }),
            'apps/api/tier/health/pkg-build.config.ts': 'export default {}',
            'apps/api/tier/health/tsconfig.json': '{"include":["pkg-build.config.ts"]}',
        })
        expect(checkBuildStandard(root).map((issue) => issue.message)).toContain(
            'build script must run pkg-build (see docs/architecture/standardization.md)'
        )
    })

    it('rejects a package with config but no pkg-build script or devDependency', () => {
        const root = fixture({
            'packages/thing/package.json': JSON.stringify({
                name: '@deployer/thing',
                scripts: { build: 'bun build src/index.ts' },
            }),
            'packages/thing/pkg-build.config.ts': 'export default {}',
            'packages/thing/tsconfig.json': '{"include":["pkg-build.config.ts"]}',
        })
        const messages = checkBuildStandard(root).map((issue) => issue.message)
        expect(messages).toContain('pkg-build.config.ts exists but no build script runs pkg-build')
        expect(messages).toContain('missing @n0safe-labs/pkg-build in devDependencies')
    })

    it('rejects a legacy pkgBuild block and a language SDK with a TS pkg-build config', () => {
        const root = fixture({
            'packages/thing/package.json': JSON.stringify({
                name: '@deployer/thing',
                scripts: { build: 'bun --bun pkg-build' },
                devDependencies: { '@n0safe-labs/pkg-build': '^1.0.3' },
                pkgBuild: { root: 'src' },
            }),
            'packages/thing/pkg-build.config.ts': 'export default {}',
            'packages/thing/tsconfig.json': '{"include":["pkg-build.config.ts"]}',
            'sdks/go/go.mod': 'module example.com/sdk\n',
            'sdks/go/pkg-build.config.ts': 'export default {}',
            'sdks/python/pyproject.toml': '[project]\nname = "sdk"\n',
        })
        const messages = checkBuildStandard(root).map((issue) => issue.message)
        expect(messages).toContain('legacy pkgBuild block; move it to pkg-build.config.ts')
        expect(messages).toContain('language SDK must not carry a TypeScript pkg-build config')
        expect(messages).toContain('Python SDK should ship py.typed (PEP 561)')
    })
})
