#!/usr/bin/env bun
/**
 * Smoke checks for the Bun 1.5 features this repository relies on.
 *
 * Usage:
 *   bun --bun scripts/check-bun-1-5.ts
 *
 * Everything runs locally and cleans up its temporary directory in `finally`.
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'

const tempRoot = mkdtempSync(join(tmpdir(), 'check-bun-1-5-'))
let passed = 0
let failed = 0

async function runCheck(
    name: string,
    fn: () => void | Promise<void>
): Promise<void> {
    try {
        await fn()
        passed += 1
        console.log(`ok - ${name}`)
    } catch (error) {
        failed += 1
        const message = error instanceof Error ? error.message : String(error)
        console.error(`not ok - ${name}: ${message}`)
    }
}

function runBun(args: readonly string[], cwd: string, timeout: number) {
    const result = spawnSync(process.execPath, [...args], {
        cwd,
        encoding: 'utf8',
        timeout,
    })
    assert.equal(
        result.error,
        undefined,
        `bun ${args.join(' ')} could not run: ${result.error?.message}`
    )
    assert.equal(
        result.status,
        0,
        `bun ${args.join(' ')} exited with ${String(result.status)}\n` +
            `stdout:\n${result.stdout}\nstderr:\n${result.stderr}`
    )
    return result
}

function prepareBuildFixture(): string {
    const buildDir = join(tempRoot, 'build-smoke')
    mkdirSync(buildDir, { recursive: true })
    writeFileSync(
        join(buildDir, 'index.ts'),
        'export function add(a: number, b: number): number {\n' +
            '    return a + b\n' +
            '}\n'
    )
    writeFileSync(
        join(buildDir, 'package.json'),
        JSON.stringify(
            {
                name: 'bun-1-5-build-smoke',
                version: '0.0.0',
                type: 'module',
            },
            null,
            4
        ) + '\n'
    )
    return buildDir
}

async function main(): Promise<void> {
    try {
        await runCheck('Bun >= 1.5.0', () => {
            const version = Bun.version
            const match = /^(\d+)\.(\d+)\.(\d+)/.exec(version)
            assert.ok(match, `cannot parse Bun version: ${version}`)
            const major = Number(match[1])
            const minor = Number(match[2])
            const patch = Number(match[3])
            assert.ok(
                major > 1 ||
                    (major === 1 && (minor > 5 || (minor === 5 && patch >= 0))),
                `Bun ${version} is older than 1.5.0`
            )
        })

        await runCheck('Promise.allKeyed', async () => {
            const result = await Promise.allKeyed({
                first: Promise.resolve(1),
                second: new Promise<number>((resolve) => {
                    setTimeout(() => resolve(2), 1)
                }),
            })
            assert.deepEqual(Object.keys(result).sort(), ['first', 'second'])
            assert.equal(result.first, 1)
            assert.equal(result.second, 2)
        })

        await runCheck('Promise.allSettledKeyed', async () => {
            const failure = new Error('expected allSettledKeyed rejection')
            const result = await Promise.allSettledKeyed({
                ok: Promise.resolve('value'),
                rejected: Promise.reject(failure),
            })
            assert.deepEqual(Object.keys(result).sort(), ['ok', 'rejected'])
            assert.equal(result.ok.status, 'fulfilled')
            assert.equal(result.ok.value, 'value')
            assert.equal(result.rejected.status, 'rejected')
            assert.equal(result.rejected.reason, failure)
        })

        await runCheck('Bun.diff createPatch/applyPatch + words', () => {
            const before = 'hello world\nline two\n'
            const after = 'hello brave world\nline 2\n'

            const patch = Bun.diff.createPatch(before, after, {
                oldFileName: 'before.txt',
                newFileName: 'after.txt',
            })
            assert.match(patch, /^--- before\.txt\n\+\+\+ after\.txt\n/)
            assert.equal(Bun.diff.applyPatch(before, patch), after)

            const parts = Bun.diff.words(before, after)
            const rebuiltBefore = parts
                .filter((part) => !part.added)
                .map((part) => part.value)
                .join('')
            const rebuiltAfter = parts
                .filter((part) => !part.removed)
                .map((part) => part.value)
                .join('')
            assert.equal(rebuiltBefore, before)
            assert.equal(rebuiltAfter, after)
            assert.ok(parts.some((part) => part.added))
            assert.ok(parts.some((part) => part.removed))

            assert.throws(
                () => Bun.diff.applyPatch(before, 'not a patch'),
                /patch/i
            )
        })

        await runCheck('Bun.Archive zip create/extract roundtrip', async () => {
            const zipPath = join(tempRoot, 'archive.zip')
            const extractDir = join(tempRoot, 'archive-extracted')
            const archive = new Bun.Archive(
                {
                    'hello.txt': 'hello from zip',
                    'nested/data.bin': new Uint8Array([1, 2, 3, 4]),
                },
                { format: 'zip' }
            )
            await Bun.write(zipPath, archive)

            const zipBytes = await Bun.file(zipPath).bytes()
            assert.equal(zipBytes[0], 0x50)
            assert.equal(zipBytes[1], 0x4b)
            assert.equal(zipBytes[2], 0x03)
            assert.equal(zipBytes[3], 0x04)

            const loaded = new Bun.Archive(zipBytes)
            const entries = await loaded.extract(extractDir)
            assert.equal(entries, 2)
            assert.equal(
                readFileSync(join(extractDir, 'hello.txt'), 'utf8'),
                'hello from zip'
            )
            assert.deepEqual(
                [...readFileSync(join(extractDir, 'nested/data.bin'))],
                [1, 2, 3, 4]
            )
        })

        await runCheck('Bun.write(tempPath, Response) streaming', async () => {
            const server = Bun.serve({
                hostname: '127.0.0.1',
                port: 0,
                fetch(request) {
                    const url = new URL(request.url)
                    return new Response(`streamed:${url.pathname}`)
                },
            })
            try {
                const response = await fetch(new URL('/streamed', server.url))
                assert.equal(response.status, 200)
                const outputPath = join(tempRoot, 'bun-write-response.txt')
                const written = await Bun.write(outputPath, response)
                const expected = 'streamed:/streamed'
                assert.equal(await Bun.file(outputPath).text(), expected)
                assert.equal(written, expected.length)
            } finally {
                await server.stop(true)
            }
        })

        await runCheck('Bun.FetchSession local fetch', async () => {
            const server = Bun.serve({
                hostname: '127.0.0.1',
                port: 0,
                fetch() {
                    return new Response('session-body')
                },
            })
            try {
                const session = new Bun.FetchSession({
                    keepAlive: { idleTimeout: 30, maxIdleSockets: 8 },
                })
                try {
                    const response = await session.fetch(server.url)
                    assert.equal(response.status, 200)
                    assert.equal(await response.text(), 'session-body')
                } finally {
                    session.close()
                }
            } finally {
                await server.stop(true)
            }
        })

        await runCheck('bun:sqlite db.function + db.aggregate', () => {
            const db = new Database(':memory:')
            try {
                db.run('create table numbers (value integer)')
                db.run('insert into numbers (value) values (1), (2), (3)')
                db.function(
                    'double_value',
                    { deterministic: true },
                    (value: number) => value * 2
                )
                const doubled = db
                    .query(
                        'select double_value(value) as value from numbers order by value'
                    )
                    .all()
                assert.deepEqual(doubled, [
                    { value: 2 },
                    { value: 4 },
                    { value: 6 },
                ])

                db.aggregate('sum_squares', {
                    start: 0,
                    step: (total: number, value: number) =>
                        total + value * value,
                    result: (total: number) => total,
                })
                const aggregate = db
                    .query('select sum_squares(value) as total from numbers')
                    .get()
                assert.deepEqual(aggregate, { total: 14 })
            } finally {
                db.close()
            }
        })

        await runCheck('import.meta.glob', () => {
            const globKeys = Object.keys(import.meta.glob('./*.ts'))
            assert.ok(
                globKeys.includes('./runtime-protocol.ts'),
                `expected ./runtime-protocol.ts in import.meta.glob keys, got ${globKeys.slice(0, 8).join(', ')}`
            )
            assert.ok(
                globKeys.includes('./runtime-conformance.ts'),
                'expected ./runtime-conformance.ts in import.meta.glob keys'
            )
            assert.equal(
                typeof import.meta.glob('./runtime-protocol.ts')[
                    './runtime-protocol.ts'
                ],
                'function'
            )
        })

        await runCheck('Bun.Glob extglob + brace', () => {
            const extglob = new Bun.Glob('**/!(*.test).ts')
            assert.equal(extglob.match('src/app.ts'), true)
            assert.equal(extglob.match('src/deep/app.ts'), true)
            assert.equal(extglob.match('src/app.test.ts'), false)
            assert.equal(extglob.match('app.test.ts'), false)

            const braceRange = new Bun.Glob('shard-{1..3}.json')
            assert.equal(braceRange.match('shard-1.json'), true)
            assert.equal(braceRange.match('shard-3.json'), true)
            assert.equal(braceRange.match('shard-4.json'), false)

            const braceList = new Bun.Glob('*.{ts,txt}')
            assert.equal(braceList.match('file.ts'), true)
            assert.equal(braceList.match('file.txt'), true)
            assert.equal(braceList.match('file.md'), false)
        })

        await runCheck('bun build --dts', () => {
            const buildDir = prepareBuildFixture()
            runBun(
                ['build', 'index.ts', '--outdir', 'dist-dts', '--dts'],
                buildDir,
                60_000
            )
            const outDir = join(buildDir, 'dist-dts')
            assert.ok(existsSync(join(outDir, 'index.js')))
            assert.ok(existsSync(join(outDir, 'index.d.ts')))
            assert.ok(existsSync(join(outDir, 'index.aot.ts')))
            const declaration = readFileSync(join(outDir, 'index.d.ts'), 'utf8')
            assert.match(
                declaration,
                /export declare function add\(a: number, b: number\): number/
            )
            const aotSource = readFileSync(join(outDir, 'index.aot.ts'), 'utf8')
            assert.ok(
                aotSource.includes('function add(a: number, b: number): number')
            )
        })

        await runCheck('bun build --library', () => {
            const buildDir = prepareBuildFixture()
            runBun(
                ['build', 'index.ts', '--outdir', 'dist-lib', '--library'],
                buildDir,
                60_000
            )
            const outDir = join(buildDir, 'dist-lib')
            assert.ok(existsSync(join(outDir, 'index.js')))
            assert.ok(existsSync(join(outDir, 'index.d.ts')))
            assert.ok(existsSync(join(outDir, 'index.aot.ts')))
            assert.ok(existsSync(join(outDir, 'package.json')))
            const pkg = JSON.parse(
                readFileSync(join(outDir, 'package.json'), 'utf8')
            ) as {
                name?: string
                main?: string
                module?: string
                types?: string
                files?: string[]
                exports?: Record<
                    string,
                    { aot?: string; types?: string; default?: string }
                >
            }
            assert.equal(pkg.name, 'bun-1-5-build-smoke')
            assert.equal(pkg.main, './index.js')
            assert.equal(pkg.module, './index.js')
            assert.equal(pkg.types, './index.d.ts')
            assert.deepEqual([...(pkg.files ?? [])].sort(), [
                'index.aot.ts',
                'index.d.ts',
                'index.js',
            ])
            assert.equal(pkg.exports?.['.']?.aot, './index.aot.ts')
            assert.equal(pkg.exports?.['.']?.types, './index.d.ts')
            assert.equal(pkg.exports?.['.']?.default, './index.js')
        })

        await runCheck('bun compile --aot --trim', () => {
            const compileDir = join(tempRoot, 'compile-smoke')
            mkdirSync(compileDir, { recursive: true })
            writeFileSync(join(compileDir, 'entry.ts'), 'console.log("ok")\n')
            // `--no-script` plus cwd=compileDir avoids running this repo's
            // package.json "compile" script instead of Bun's compiler.
            runBun(
                [
                    '--no-script',
                    'compile',
                    '--aot',
                    '--trim',
                    'entry.ts',
                    '--outfile',
                    'compiled',
                ],
                compileDir,
                120_000
            )
            const binaryPath = join(compileDir, 'compiled')
            assert.ok(existsSync(binaryPath))
            const run = spawnSync(binaryPath, [], {
                cwd: compileDir,
                encoding: 'utf8',
                timeout: 15_000,
            })
            assert.equal(run.error, undefined)
            assert.equal(run.status, 0)
            assert.ok(run.stdout.trim().includes('ok'))
        })
    } finally {
        rmSync(tempRoot, { recursive: true, force: true })
    }

    // Not exercised here: Bun.redis, Bun.SQL, and HTTP/2 Bun.serve require a
    // live external service or TLS fixtures that this repo-local smoke check
    // intentionally does not depend on.
    console.log(`summary: ${passed} passed, ${failed} failed`)
    if (failed > 0) process.exitCode = 1
}

await main()
