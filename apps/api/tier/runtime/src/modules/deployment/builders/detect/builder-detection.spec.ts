import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { detectBuilder } from './builder-detection'

const contexts: string[] = []

/** A build context whose root contains exactly these files. */
const contextWith = (...files: string[]): string => {
    const dir = mkdtempSync(path.join(tmpdir(), 'deployer-detect-'))
    contexts.push(dir)
    for (const file of files) {
        writeFileSync(path.join(dir, file), '', 'utf8')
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
            'package.json',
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

    it('prefers an explicit railpack config over a nixpacks config and over the language', () => {
        const detection = detectBuilder(
            contextWith('nixpacks.toml', 'railpack.toml', 'package.json')
        )

        expect(detection).toMatchObject({
            kind: 'builder',
            builder: 'railpack',
            reason: expect.stringContaining('railpack.toml'),
        })
    })

    it('detects an explicit nixpacks config', () => {
        const detection = detectBuilder(
            contextWith('nixpacks.json', 'package.json')
        )

        expect(detection).toMatchObject({
            kind: 'builder',
            builder: 'nixpacks',
            reason: expect.stringContaining('nixpacks.json'),
        })
    })

    it.each([
        ['package.json', 'Node.js'],
        ['requirements.txt', 'Python'],
        ['pyproject.toml', 'Python'],
        ['Pipfile', 'Python'],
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

    it('reports a static site as unsupported instead of naming a builder that cannot run', () => {
        const detection = detectBuilder(contextWith('index.html'))

        expect(detection).toMatchObject({
            kind: 'unsupported',
            reason: expect.stringContaining('static site'),
        })
        expect(detection).toMatchObject({
            reason: expect.stringMatching(/static builder[\s\S]*build command/i),
        })
    })

    it('treats a package.json + index.html as a build, not as a static site', () => {
        expect(
            detectBuilder(contextWith('package.json', 'index.html'))?.kind
        ).toBe('builder')
    })
})
