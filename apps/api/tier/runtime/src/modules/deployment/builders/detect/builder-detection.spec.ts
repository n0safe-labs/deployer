import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { detectBuilder } from './builder-detection'

const contexts: string[] = []

/** A build context whose root contains exactly these files (sub-directories are created). */
const contextWith = (...files: string[]): string => {
    const dir = mkdtempSync(path.join(tmpdir(), 'deployer-detect-'))
    contexts.push(dir)
    for (const file of files) {
        const target = path.join(dir, file)
        mkdirSync(path.dirname(target), { recursive: true })
        writeFileSync(target, '', 'utf8')
    }
    return dir
}

afterEach(() => {
    for (const dir of contexts.splice(0)) {
        rmSync(dir, { recursive: true, force: true })
    }
})

describe('detectBuilder', () => {
    it('returns null when the repository shows no buildable signal', () => {
        expect(detectBuilder(contextWith('README.md', 'LICENSE'))).toBeNull()
    })

    it('prefers a Dockerfile over every other signal', () => {
        const context = contextWith(
            'Dockerfile',
            'docker-compose.yml',
            'railpack.toml',
            'nixpacks.toml',
            'buildpack.toml',
            'project.toml',
            'package.json',
            'pnpm-workspace.yaml',
            'pnpm-lock.yaml',
            'index.html'
        )

        expect(detectBuilder(context)).toEqual({
            kind: 'builder',
            builder: 'dockerfile',
            reason: expect.stringContaining('Dockerfile'),
        })
    })

    it.each([
        'docker-compose.yml',
        'docker-compose.yaml',
        'compose.yml',
        'compose.yaml',
    ])('detects a compose project from %s', (composeFile) => {
        const detection = detectBuilder(
            contextWith(composeFile, 'package.json', 'index.html')
        )

        expect(detection).toMatchObject({
            kind: 'builder',
            builder: 'docker_compose',
            reason: expect.stringContaining(composeFile),
        })
    })

    it('prefers an explicit railpack config over nixpacks, CNB and the language', () => {
        const detection = detectBuilder(
            contextWith(
                'nixpacks.toml',
                'railpack.toml',
                'buildpack.toml',
                'project.toml',
                'package.json'
            )
        )

        expect(detection).toMatchObject({
            kind: 'builder',
            builder: 'railpack',
            reason: expect.stringContaining('railpack.toml'),
        })
    })

    it('prefers an explicit nixpacks config over a CNB descriptor and the language', () => {
        const detection = detectBuilder(
            contextWith(
                'nixpacks.json',
                'buildpack.toml',
                'project.toml',
                'package.json'
            )
        )

        expect(detection).toMatchObject({
            kind: 'builder',
            builder: 'nixpacks',
            reason: expect.stringContaining('nixpacks.json'),
        })
    })

    it.each(['buildpack.toml', 'project.toml'])(
        'detects a Cloud Native Buildpacks project from %s',
        (cnbFile) => {
            const detection = detectBuilder(
                contextWith(cnbFile, 'package.json')
            )

            expect(detection).toMatchObject({
                kind: 'builder',
                builder: 'buildpack',
                reason: expect.stringContaining(cnbFile),
            })
        }
    )

    it.each([
        ['package.json', 'Node.js'],
        ['requirements.txt', 'Python'],
        ['pyproject.toml', 'Python'],
        ['Pipfile', 'Python'],
        ['setup.py', 'Python'],
        ['go.mod', 'Go'],
        ['Cargo.toml', 'Rust'],
        ['composer.json', 'PHP'],
        ['Gemfile', 'Ruby'],
    ])('detects %s as a %s project', (manifest, language) => {
        const detection = detectBuilder(contextWith(manifest, 'index.html'))

        expect(detection?.kind).toBe('builder')
        expect(detection).toMatchObject({
            builder: 'nixpacks',
            reason: expect.stringContaining(language),
        })
        expect(detection?.kind === 'builder' ? detection.reason : '').toContain(
            manifest
        )
    })

    it.each([
        ['pnpm-lock.yaml', 'Node.js', 'pnpm lockfile'],
        ['yarn.lock', 'Node.js', 'yarn lockfile'],
        ['package-lock.json', 'Node.js', 'npm lockfile'],
        ['npm-shrinkwrap.json', 'Node.js', 'npm lockfile'],
        ['bun.lock', 'Node.js', 'Bun lockfile'],
        ['bun.lockb', 'Node.js', 'Bun lockfile'],
        ['.nvmrc', 'Node.js', 'Node version pin'],
        ['.node-version', 'Node.js', 'Node version pin'],
        ['.python-version', 'Python', 'Python version pin'],
        ['runtime.txt', 'Python', 'Python runtime'],
        ['Pipfile.lock', 'Python', 'Pipenv lockfile'],
        ['poetry.lock', 'Python', 'Poetry lockfile'],
        ['uv.lock', 'Python', 'uv lockfile'],
        ['go.work', 'Go', 'Go workspace'],
        ['Cargo.lock', 'Rust', 'Cargo lockfile'],
        ['composer.lock', 'PHP', 'Composer lockfile'],
        ['.ruby-version', 'Ruby', 'Ruby version pin'],
        ['Gemfile.lock', 'Ruby', 'Bundler lockfile'],
        ['mix.lock', 'Elixir', 'Mix lockfile'],
    ])(
        'detects %s as a package-manager or runtime signal for %s',
        (signalFile, language, label) => {
            const detection = detectBuilder(
                contextWith(signalFile, 'index.html')
            )

            expect(detection?.kind).toBe('builder')
            expect(detection).toMatchObject({
                builder: 'nixpacks',
                reason: expect.stringContaining(language),
            })
            expect(
                detection?.kind === 'builder' ? detection.reason : ''
            ).toContain(signalFile)
            expect(
                detection?.kind === 'builder' ? detection.reason : ''
            ).toContain(label)
        }
    )

    it.each([
        ['mix.exs', 'Elixir'],
        ['deno.json', 'Deno'],
        ['deno.jsonc', 'Deno'],
        ['global.json', '.NET'],
    ])('detects the language manifest %s for %s', (manifest, language) => {
        const detection = detectBuilder(contextWith(manifest, 'index.html'))

        expect(detection?.kind).toBe('builder')
        expect(detection).toMatchObject({
            builder: 'nixpacks',
            reason: expect.stringContaining(language),
        })
        expect(detection?.kind === 'builder' ? detection.reason : '').toContain(
            manifest
        )
    })

    it.each([
        ['pnpm-workspace.yaml', 'pnpm workspace'],
        ['lerna.json', 'Lerna workspace'],
        ['nx.json', 'Nx workspace'],
        ['turbo.json', 'Turborepo workspace'],
    ])('detects a Node workspace from %s', (workspaceFile, label) => {
        const detection = detectBuilder(
            contextWith(workspaceFile, 'index.html')
        )

        expect(detection?.kind).toBe('builder')
        if (detection?.kind !== 'builder') return
        expect(detection.builder).toBe('nixpacks')
        expect(detection.reason).toContain('Node.js workspace project')
        expect(detection.reason).toContain(workspaceFile)
        expect(detection.reason).toContain(label)
    })

    it('names the workspace and package manager that justify a Node buildpack build', () => {
        const detection = detectBuilder(
            contextWith(
                'package.json',
                'pnpm-workspace.yaml',
                'pnpm-lock.yaml',
                'index.html'
            )
        )

        expect(detection?.kind).toBe('builder')
        if (detection?.kind !== 'builder') return
        expect(detection.builder).toBe('nixpacks')
        expect(detection.reason).toContain('Node.js workspace project')
        expect(detection.reason).toContain('package.json')
        expect(detection.reason).toContain('pnpm-workspace.yaml')
        expect(detection.reason).toContain('pnpm lockfile')
        expect(detection.reason).toContain('pnpm-lock.yaml')
    })

    it('names the package.json workspaces field when it marks a Node monorepo', () => {
        const context = contextWith('package.json')
        writeFileSync(
            path.join(context, 'package.json'),
            JSON.stringify({ workspaces: ['apps/*'] }),
            'utf8'
        )

        const detection = detectBuilder(context)

        expect(detection?.kind).toBe('builder')
        if (detection?.kind !== 'builder') return
        expect(detection.reason).toContain('Node.js workspace project')
        expect(detection.reason).toContain('workspaces field in package.json')
    })

    it('names go.work as the Go workspace when go.mod is also present', () => {
        const detection = detectBuilder(contextWith('go.mod', 'go.work'))

        expect(detection?.kind).toBe('builder')
        if (detection?.kind !== 'builder') return
        expect(detection.builder).toBe('nixpacks')
        expect(detection.reason).toContain('Go workspace project')
        expect(detection.reason).toContain('go.work')
    })

    it.each(['App.csproj', 'Worker.fsproj', 'Library.CsProj'])(
        'detects a root .NET project file %s',
        (projectFile) => {
            const detection = detectBuilder(
                contextWith(projectFile, 'index.html')
            )

            expect(detection?.kind).toBe('builder')
            if (detection?.kind !== 'builder') return
            expect(detection.builder).toBe('nixpacks')
            expect(detection.reason).toContain('.NET project')
            expect(detection.reason).toContain(projectFile)
        }
    )

    it('does not guess a .NET project from a sub-directory', () => {
        expect(detectBuilder(contextWith('src/App.csproj'))).toBeNull()
    })

    it.each([
        'src/Dockerfile',
        'docker/Dockerfile.prod',
        'deploy/docker-compose.yml',
        'infra/compose.yaml',
    ])('does not infer %s outside the build-context root', (file) => {
        expect(detectBuilder(contextWith(file))).toBeNull()
    })

    it('still detects a root language signal when a Dockerfile is only in a sub-directory', () => {
        const detection = detectBuilder(
            contextWith('package.json', 'docker/Dockerfile')
        )

        expect(detection).toMatchObject({
            kind: 'builder',
            builder: 'nixpacks',
            reason: expect.stringContaining('package.json'),
        })
    })

    it('reports a static site as unsupported instead of naming a builder that cannot run', () => {
        const detection = detectBuilder(contextWith('index.html'))

        expect(detection).toMatchObject({
            kind: 'unsupported',
            reason: expect.stringContaining('static site'),
        })
        expect(detection).toMatchObject({
            reason: expect.stringMatching(
                /static[\s\S]*builder[\s\S]*build command/i
            ),
        })
    })

    it('treats a package.json + index.html as a build, not as a static site', () => {
        expect(
            detectBuilder(contextWith('package.json', 'index.html'))?.kind
        ).toBe('builder')
    })

    it('treats a package-manager signal + index.html as a build, not as a static site', () => {
        expect(
            detectBuilder(contextWith('pnpm-lock.yaml', 'index.html'))
        ).toMatchObject({
            kind: 'builder',
            builder: 'nixpacks',
        })
    })
})
