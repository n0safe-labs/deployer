import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import {
    CORE_ENV_KEYS,
    evaluateReadmeEnv,
    extractBunRunScripts,
    extractFencedCodeBlocks,
    parseEnvExampleKeys,
    parseEnvTables,
} from '../check-readme-env'

function repoFile(relativePath: string): string {
    return readFileSync(
        new URL(`../../${relativePath}`, import.meta.url),
        'utf8'
    )
}

const coreTableRows = CORE_ENV_KEYS.map(
    (key) => `| \`${key}\` | Purpose for ${key} |`
).join('\n')

const validReadme = [
    '# Demo',
    '',
    '```bash',
    'bun run dev -- --port 3000',
    'bun install',
    'bun x turbo run lint',
    '```',
    '',
    '| Variable | Purpose |',
    '| --- | --- |',
    coreTableRows,
    '',
    '| Option | Description |',
    '| --- | --- |',
    '| `ignored` | Not an env table. |',
].join('\n')

const validEnvExample = CORE_ENV_KEYS.map((key) => `${key}=value`).join('\n')

const validPackageJson = { scripts: { dev: 'turbo dev' } }

describe('extractFencedCodeBlocks and extractBunRunScripts', () => {
    it('reads backtick and tilde fenced blocks only', () => {
        const markdown = [
            '# Title',
            '```bash',
            'bun install',
            'bun run dev # local dev',
            'bun run upgrade --dry-run',
            'bun x turbo run lint',
            '```',
            '',
            '~~~sh',
            'bun run check',
            '~~~',
        ].join('\n')

        expect(extractFencedCodeBlocks(markdown)).toEqual([
            [
                'bun install',
                'bun run dev # local dev',
                'bun run upgrade --dry-run',
                'bun x turbo run lint',
            ].join('\n'),
            'bun run check',
        ])
    })

    it('extracts bun run scripts, ignores install/x, and accepts -- args', () => {
        const markdown = [
            '```bash',
            'bun install',
            'bun run dev # comment',
            'bun run upgrade --dry-run',
            'bun run test -- --watch',
            'bun run dev:local -- --port 3000',
            'bun x turbo run lint',
            '# bun run commented-out',
            '```',
            '',
            '```',
            'bun run check',
            '```',
        ].join('\n')

        expect(extractBunRunScripts(markdown)).toEqual([
            'dev',
            'upgrade',
            'test',
            'dev:local',
            'check',
        ])
    })
})

describe('parseEnvExampleKeys', () => {
    it('accepts active and commented KEY= entries', () => {
        const content = [
            'COMPOSE_PROJECT_NAME=nextjs-nestjs',
            '# SETUP_DATABASE_URL=postgresql://user:pass@host:5432/db',
            '#   MANAGED_GLOBAL_DB_PASSWORD=',
            'DEPLOYER_PREFIX=',
            'NODE_ENV=development',
            '# just a prose comment',
        ].join('\n')

        expect(parseEnvExampleKeys(content)).toEqual(
            new Set([
                'COMPOSE_PROJECT_NAME',
                'SETUP_DATABASE_URL',
                'MANAGED_GLOBAL_DB_PASSWORD',
                'DEPLOYER_PREFIX',
                'NODE_ENV',
            ])
        )
    })
})

describe('parseEnvTables', () => {
    it('parses rows from a Variable table and ignores other tables', () => {
        const markdown = [
            '| Variable | Purpose |',
            '| --- | --- |',
            '| `FOO` | First purpose |',
            '| `BAR` | Second purpose |',
            '',
            '| Option | Description |',
            '| --- | --- |',
            '| `Other` | Ignored |',
        ].join('\n')

        expect(parseEnvTables(markdown)).toEqual({
            tableCount: 1,
            issues: [],
            rows: [
                { key: 'FOO', purpose: 'First purpose' },
                { key: 'BAR', purpose: 'Second purpose' },
            ],
        })
    })

    it('recognizes a Name header and reports malformed rows', () => {
        const markdown = [
            '| Name | Purpose |',
            '| --- | --- |',
            '| `GOOD_KEY` | Fine |',
            '| not-backticked | Broken |',
        ].join('\n')

        const parsed = parseEnvTables(markdown)
        expect(parsed.tableCount).toBe(1)
        expect(parsed.rows).toEqual([{ key: 'GOOD_KEY', purpose: 'Fine' }])
        expect(parsed.issues).toHaveLength(1)
    })
})

describe('evaluateReadmeEnv', () => {
    it('passes a valid README, package.json and .env.example', () => {
        expect(
            evaluateReadmeEnv({
                readme: validReadme,
                packageJson: validPackageJson,
                envExample: validEnvExample,
            })
        ).toEqual({ ok: true, violations: [] })
    })

    it('fails an unknown bun run script', () => {
        const readme = `${validReadme}\n~~~\nbun run missing-script\n~~~\n`
        const result = evaluateReadmeEnv({
            readme,
            packageJson: validPackageJson,
            envExample: validEnvExample,
        })

        expect(result.ok).toBe(false)
        expect(
            result.violations.some((violation) =>
                violation.includes('missing-script')
            )
        ).toBe(true)
    })

    it('fails an env key missing from .env.example', () => {
        const readme = validReadme.replace(
            coreTableRows,
            `${coreTableRows}\n| \`NOT_IN_EXAMPLE\` | Unknown key |`
        )
        const result = evaluateReadmeEnv({
            readme,
            packageJson: validPackageJson,
            envExample: validEnvExample,
        })

        expect(result.ok).toBe(false)
        expect(
            result.violations.some((violation) =>
                violation.includes('NOT_IN_EXAMPLE')
            )
        ).toBe(true)
    })

    it('fails a duplicate env key', () => {
        const readme = validReadme.replace(
            coreTableRows,
            `${coreTableRows}\n| \`API_PORT\` | Duplicate |`
        )
        const result = evaluateReadmeEnv({
            readme,
            packageJson: validPackageJson,
            envExample: validEnvExample,
        })

        expect(result.ok).toBe(false)
        expect(
            result.violations.some(
                (violation) =>
                    violation.includes('API_PORT') &&
                    /more than once/i.test(violation)
            )
        ).toBe(true)
    })

    it('fails a missing core env key', () => {
        const readme = validReadme.replace(
            `| \`NODE_ENV\` | Purpose for NODE_ENV |\n`,
            ''
        )
        const result = evaluateReadmeEnv({
            readme,
            packageJson: validPackageJson,
            envExample: validEnvExample,
        })

        expect(result.ok).toBe(false)
        expect(
            result.violations.some(
                (violation) =>
                    violation.includes('NODE_ENV') && /missing/i.test(violation)
            )
        ).toBe(true)
    })

    it('fails an empty purpose', () => {
        const readme = validReadme.replace(
            '| `API_PORT` | Purpose for API_PORT |',
            '| `API_PORT` |  |'
        )
        const result = evaluateReadmeEnv({
            readme,
            packageJson: validPackageJson,
            envExample: validEnvExample,
        })

        expect(result.ok).toBe(false)
        expect(
            result.violations.some(
                (violation) =>
                    violation.includes('API_PORT') &&
                    /empty purpose/i.test(violation)
            )
        ).toBe(true)
    })

    it('fails missing or malformed inputs instead of reporting healthy', () => {
        expect(
            evaluateReadmeEnv({
                readme: '',
                packageJson: null,
                envExample: '',
            }).ok
        ).toBe(false)
        expect(
            evaluateReadmeEnv({
                readme: validReadme,
                packageJson: {},
                envExample: validEnvExample,
            }).ok
        ).toBe(false)
        expect(
            evaluateReadmeEnv({
                readme: validReadme,
                packageJson: validPackageJson,
                envExample: '',
            }).ok
        ).toBe(false)
    })
})

describe('real repository README', () => {
    it('passes against README.md, package.json and .env.example', () => {
        const result = evaluateReadmeEnv({
            readme: repoFile('README.md'),
            packageJson: JSON.parse(repoFile('package.json')) as unknown,
            envExample: repoFile('.env.example'),
        })

        expect(result.violations).toEqual([])
        expect(result.ok).toBe(true)
    })

    it('documents the core quickstart env keys', () => {
        const documented = new Set(
            parseEnvTables(repoFile('README.md')).rows.map((row) => row.key)
        )
        for (const key of [
            'COMPOSE_PROJECT_NAME',
            'COMPOSE_PROFILES',
            'DEPLOYER_PREFIX',
            'AUTH_BASE_DOMAIN',
            'NEXT_PUBLIC_API_URL',
            'API_PORT',
            'NEXT_PUBLIC_APP_URL',
            'NEXT_PUBLIC_APP_PORT',
            'SETUP_DATABASE_URL',
            'ADMIN_BOOTSTRAP',
            'NODE_ENV',
        ]) {
            expect(documented.has(key)).toBe(true)
        }
    })
})
