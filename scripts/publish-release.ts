#!/usr/bin/env bun
/**
 * Publish the release artifacts produced by `scripts/release-manifest.ts` to an
 * S3-compatible bucket and (optionally) a CDN.
 *
 * The five manifest files are the release contract:
 *   release-manifest.json, release-manifest.json.sig, release-manifest.sha256,
 *   release-artifacts.json, setup-ui-artifact.json
 *
 * This script uses the `aws` CLI (`aws s3 cp`/`aws s3 sync`), not an SDK. The
 * bucket/CDN stay operator-configured:
 *
 *   DEPLOYER_RELEASE_BUCKET       bucket name or s3://bucket/prefix (required)
 *   DEPLOYER_RELEASE_CDN_URL      public base URL for the bucket root; include
 *                                 the bucket prefix when DEPLOYER_RELEASE_BUCKET
 *                                 contains one (recommended)
 *   DEPLOYER_RELEASE_PREFIX       release key prefix (default releases/<version>)
 *   DEPLOYER_SETUP_UI_PREFIX      UI key prefix (default setup-ui/<uiVersion>)
 *   DEPLOYER_RELEASE_PUBLIC_KEY   optional Ed25519 public key for re-verification
 *   DEPLOYER_RELEASE_PUBLIC_KEY_FILE
 *   DEPLOYER_RELEASE_KEY_ID       optional expected signing key id
 *   DEPLOYER_RELEASE_S3_SSE       optional `--sse` value (e.g. AES256)
 *   DEPLOYER_RELEASE_S3_ACL       optional `--acl` value (do not use with
 *                                 modern buckets that disable ACLs)
 *
 * Credentials are the normal AWS CLI chain (AWS_ACCESS_KEY_ID /
 * AWS_SECRET_ACCESS_KEY / profile / instance role) plus AWS_REGION and, for an
 * S3-compatible endpoint, AWS_ENDPOINT_URL_S3. Nothing here invents a new
 * credential store.
 *
 * Usage:
 *   bun --bun scripts/publish-release.ts [--out release] [--check|--dry-run]
 *     [--setup-ui-dir apps/setup/ui/dist]
 */

import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'

import {
    hashManifest,
    releaseManifestSchema,
    sha256Hex,
    verifyManifestSignature,
    type ReleaseManifest,
} from '../packages/release/src/index'

type CliOptions = {
    readonly check: boolean
    readonly dryRun: boolean
    readonly help: boolean
    readonly outDir?: string
    readonly prefix?: string
    readonly setupUiDir?: string
    readonly setupUiPrefix?: string
}

type SetupUiFile = {
    readonly path: string
    readonly size: number
    readonly sha256: string
}

type SetupUiArtifact = {
    readonly uiVersion: string
    readonly sha256: string
    readonly files: readonly SetupUiFile[]
}

type ReleaseFile = {
    readonly name: string
    readonly path: string
    readonly contentType: string
    readonly cacheControl: string
}

type Upload = {
    readonly name: string
    readonly path: string
    readonly s3: string
    readonly url: string
    readonly contentType: string
    readonly cacheControl: string
}

type LocalRelease = {
    readonly outDir: string
    readonly manifest: ReleaseManifest
    readonly canonicalHash: string
    readonly setupUi: SetupUiArtifact
    readonly files: readonly ReleaseFile[]
}

class UsageError extends Error {}

const fail = (message: string): never => {
    throw new UsageError(message)
}

const nonEmpty = (value: string | undefined): string | undefined => {
    const trimmed = value?.trim()
    return trimmed === undefined || trimmed.length === 0 ? undefined : trimmed
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

const stringField = (
    record: Record<string, unknown>,
    key: string
): string | undefined => {
    const value = record[key]
    return typeof value === 'string' ? value : undefined
}

const readJson = (path: string): unknown =>
    JSON.parse(readFileSync(path, 'utf8')) as unknown

const normalizeHash = (value: string): string =>
    value
        .trim()
        .replace(/^sha256:/i, '')
        .toLowerCase()

const asAbsolute = (value: string): string =>
    isAbsolute(value) ? value : resolve(process.cwd(), value)

const parseArgs = (argv: readonly string[]): CliOptions => {
    const options: {
        check: boolean
        dryRun: boolean
        help: boolean
        outDir?: string
        prefix?: string
        setupUiDir?: string
        setupUiPrefix?: string
    } = { check: false, dryRun: false, help: false }

    for (let index = 0; index < argv.length; index += 1) {
        const argument = argv[index]
        if (argument === undefined) break
        if (argument === '-h' || argument === '--help') {
            return { ...options, help: true }
        }
        if (!argument.startsWith('--')) {
            fail(`Unknown argument '${argument}' (try --help)`)
        }
        const equals = argument.indexOf('=')
        const name =
            equals === -1 ? argument.slice(2) : argument.slice(2, equals)
        const inline = equals === -1 ? undefined : argument.slice(equals + 1)
        const take = (): string => {
            if (inline !== undefined) return inline
            const next = argv[index + 1]
            if (next === undefined) fail(`--${name} needs a value`)
            index += 1
            return next
        }

        switch (name) {
            case 'out':
            case 'out-dir':
                options.outDir = take()
                break
            case 'prefix':
                options.prefix = take()
                break
            case 'setup-ui-dir':
                options.setupUiDir = take()
                break
            case 'setup-ui-prefix':
                options.setupUiPrefix = take()
                break
            case 'check':
                options.check = true
                break
            case 'dry-run':
                options.dryRun = true
                break
            default:
                fail(`Unknown option '--${name}' (try --help)`)
        }
    }
    return options
}

const usage = (): void => {
    console.log(`Publish signed release artifacts to an S3-compatible bucket.

Usage: bun --bun scripts/publish-release.ts [options]

Options:
  --out <dir>              artifact directory (default: DEPLOYER_RELEASE_OUT or release)
  --setup-ui-dir <dir>     built setup-UI directory to sync (optional)
  --prefix <key>           release prefix (default: DEPLOYER_RELEASE_PREFIX or releases/<version>)
  --setup-ui-prefix <key>  UI prefix (default: DEPLOYER_SETUP_UI_PREFIX or setup-ui/<uiVersion>)
  --check                  validate local artifacts and print the target; upload nothing
  --dry-run                print the aws commands; upload nothing
  -h, --help               this text

Required for an upload:
  DEPLOYER_RELEASE_BUCKET  bucket name or s3://bucket/prefix
  aws CLI                  on PATH, with its normal credential chain

Recommended:
  DEPLOYER_RELEASE_CDN_URL public base URL for printed/recorded URLs
  AWS_REGION               bucket region
  AWS_ENDPOINT_URL_S3      custom S3-compatible endpoint

The five release-contract files are uploaded under <prefix>/. When
--setup-ui-dir is passed, the hashed UI files are synced under
<setup-ui-prefix>/ after verifying every file against setup-ui-artifact.json.
`)
}

const loadPublicKey = (): string | undefined => {
    const inline = nonEmpty(process.env.DEPLOYER_RELEASE_PUBLIC_KEY)
    if (inline !== undefined) return inline

    const file = nonEmpty(process.env.DEPLOYER_RELEASE_PUBLIC_KEY_FILE)
    if (file === undefined) return undefined
    if (!existsSync(file)) {
        fail(`DEPLOYER_RELEASE_PUBLIC_KEY_FILE does not exist: ${file}`)
    }
    const value = readFileSync(file, 'utf8').trim()
    if (value.length === 0) {
        fail(`DEPLOYER_RELEASE_PUBLIC_KEY_FILE is empty: ${file}`)
    }
    return value
}

const readSetupUiArtifact = (outDir: string): SetupUiArtifact => {
    const path = join(outDir, 'setup-ui-artifact.json')
    if (!existsSync(path)) return fail(`Missing setup UI artifact: ${path}`)
    const raw = readJson(path)
    if (!isRecord(raw)) {
        return fail(`setup-ui-artifact.json is not an object: ${path}`)
    }
    const uiVersion = stringField(raw, 'uiVersion')
    const hash = stringField(raw, 'sha256')
    const files = raw.files
    if (uiVersion === undefined || uiVersion.length === 0) {
        return fail('setup-ui-artifact.json has no uiVersion')
    }
    if (hash === undefined || !/^(?:sha256:)?[0-9a-f]{64}$/i.test(hash)) {
        return fail('setup-ui-artifact.json has no sha256')
    }
    if (!Array.isArray(files) || files.length === 0) {
        return fail('setup-ui-artifact.json has no files')
    }

    const parsed = files.map((entry: unknown, index: number): SetupUiFile => {
        if (!isRecord(entry)) {
            return fail(
                `setup-ui-artifact.json file ${String(index)} is not an object`
            )
        }
        const filePath = stringField(entry, 'path')
        const size = entry.size
        const sha256 = stringField(entry, 'sha256')
        if (
            filePath === undefined ||
            typeof size !== 'number' ||
            !Number.isSafeInteger(size) ||
            sha256 === undefined
        ) {
            return fail(
                `setup-ui-artifact.json file ${String(index)} is incomplete`
            )
        }
        return { path: filePath, size, sha256 }
    })
    return { uiVersion, sha256: normalizeHash(hash), files: parsed }
}

const verifySetupUiDir = (
    directory: string,
    artifact: SetupUiArtifact
): void => {
    if (!existsSync(directory)) {
        fail(`setup UI directory does not exist: ${directory}`)
    }
    for (const file of artifact.files) {
        const absolute = resolve(directory, file.path)
        const inside = relative(directory, absolute)
        if (inside.startsWith('..') || isAbsolute(inside)) {
            fail(
                `setup-ui-artifact.json path escapes the artifact: '${file.path}'`
            )
        }
        if (!existsSync(absolute)) {
            fail(`setup UI artifact file is missing: ${absolute}`)
        }
        const bytes = readFileSync(absolute)
        if (bytes.byteLength !== file.size) {
            fail(
                `setup UI artifact '${file.path}' is ${String(bytes.byteLength)} bytes, artifact says ${String(file.size)}`
            )
        }
        if (sha256Hex(bytes) !== file.sha256) {
            fail(`setup UI artifact '${file.path}' does not match its sha256`)
        }
    }
}

const validate = (options: CliOptions): LocalRelease => {
    const outDir = asAbsolute(
        options.outDir ?? process.env.DEPLOYER_RELEASE_OUT ?? 'release'
    )
    const manifestPath = join(outDir, 'release-manifest.json')
    const signaturePath = `${manifestPath}.sig`
    const hashPath = join(outDir, 'release-manifest.sha256')
    const artifactsPath = join(outDir, 'release-artifacts.json')

    for (const required of [
        manifestPath,
        signaturePath,
        hashPath,
        artifactsPath,
        join(outDir, 'setup-ui-artifact.json'),
    ]) {
        if (!existsSync(required)) fail(`Missing release artifact: ${required}`)
    }

    const manifest = releaseManifestSchema.parse(readJson(manifestPath))
    const canonicalHash = hashManifest(manifest)
    const recordedHash = normalizeHash(readFileSync(hashPath, 'utf8'))
    if (recordedHash !== canonicalHash) {
        fail(
            `release-manifest.sha256 does not match the manifest (recorded ${recordedHash}, actual ${canonicalHash})`
        )
    }

    const signature = manifest.signature
    if (signature === null) {
        return fail('Release manifest is unsigned; refusing to publish it')
    }
    if (readFileSync(signaturePath, 'utf8').trim() !== signature.value) {
        fail('release-manifest.json.sig does not match the manifest signature')
    }

    const publicKey = loadPublicKey()
    if (publicKey === undefined) {
        console.warn(
            'warn: no DEPLOYER_RELEASE_PUBLIC_KEY/_FILE; publishing a manifest whose signature was not re-verified here'
        )
    } else {
        const expectedKeyId = nonEmpty(process.env.DEPLOYER_RELEASE_KEY_ID)
        const verification = verifyManifestSignature(manifest, {
            publicKey,
            requireSignature: true,
            ...(expectedKeyId === undefined ? {} : { expectedKeyId }),
        })
        if (!verification.valid) {
            fail(
                `Release manifest signature did not verify: ${verification.reason ?? 'unknown reason'}`
            )
        }
    }

    const artifactsRaw = readJson(artifactsPath)
    if (!isRecord(artifactsRaw)) {
        return fail('release-artifacts.json is not an object')
    }
    const release = artifactsRaw.release
    if (!isRecord(release) || release.version !== manifest.release.version) {
        fail(
            'release-artifacts.json does not describe the same release version as the manifest'
        )
    }
    const manifestInfo = artifactsRaw.manifest
    if (
        !isRecord(manifestInfo) ||
        normalizeHash(stringField(manifestInfo, 'sha256') ?? '') !==
            canonicalHash
    ) {
        fail('release-artifacts.json does not record the manifest sha256')
    }

    const setupUi = readSetupUiArtifact(outDir)
    if (normalizeHash(manifest.artifacts.setupUi.sha256) !== setupUi.sha256) {
        fail(
            'setup-ui-artifact.json sha256 does not match the manifest setup UI artifact'
        )
    }
    if (manifest.artifacts.setupUi.version !== setupUi.uiVersion) {
        fail(
            'setup-ui-artifact.json version does not match the manifest setup UI version'
        )
    }
    if (options.setupUiDir !== undefined) {
        verifySetupUiDir(asAbsolute(options.setupUiDir), setupUi)
    }

    return {
        outDir,
        manifest,
        canonicalHash,
        setupUi,
        files: [
            {
                name: 'release-manifest.json',
                path: manifestPath,
                contentType: 'application/json',
                cacheControl: 'public, max-age=60',
            },
            {
                name: 'release-manifest.json.sig',
                path: signaturePath,
                contentType: 'text/plain; charset=utf-8',
                cacheControl: 'public, max-age=60',
            },
            {
                name: 'release-manifest.sha256',
                path: hashPath,
                contentType: 'text/plain; charset=utf-8',
                cacheControl: 'public, max-age=60',
            },
            {
                name: 'release-artifacts.json',
                path: artifactsPath,
                contentType: 'application/json',
                cacheControl: 'public, max-age=60',
            },
            {
                name: 'setup-ui-artifact.json',
                path: join(outDir, 'setup-ui-artifact.json'),
                contentType: 'application/json',
                cacheControl: 'public, max-age=60',
            },
        ],
    }
}

const parseBucket = (input: string): { bucket: string; prefix: string } => {
    const withoutScheme = input.replace(/^s3:\/\//i, '').replace(/\/+$/, '')
    const slash = withoutScheme.indexOf('/')
    const bucket = slash === -1 ? withoutScheme : withoutScheme.slice(0, slash)
    const prefix = slash === -1 ? '' : withoutScheme.slice(slash + 1)
    if (bucket.length === 0) {
        fail(
            `DEPLOYER_RELEASE_BUCKET is not a bucket or s3://bucket/prefix: '${input}'`
        )
    }
    return { bucket, prefix }
}

const joinKey = (...parts: readonly string[]): string =>
    parts
        .map((part) => part.replace(/^\/+|\/+$/g, ''))
        .filter((part) => part.length > 0)
        .join('/')

const s3Url = (bucket: string, key: string): string =>
    `s3://${bucket}/${key}`.replace(/\/+$/, '')

const runAws = (args: readonly string[]): void => {
    const result = spawnSync('aws', [...args], {
        encoding: 'utf8',
        stdio: 'inherit',
    })
    if (result.error !== undefined) {
        fail(`aws: ${result.error.message}`)
    }
    if (result.status !== 0) {
        fail(`aws ${args.join(' ')} failed with exit ${String(result.status)}`)
    }
}

const main = (argv: readonly string[]): void => {
    const options = parseArgs(argv)
    if (options.help) {
        usage()
        return
    }

    const local = validate(options)
    const bucketRaw = nonEmpty(process.env.DEPLOYER_RELEASE_BUCKET)
    const cdnBase = nonEmpty(process.env.DEPLOYER_RELEASE_CDN_URL)?.replace(
        /\/+$/,
        ''
    )

    if (bucketRaw === undefined) {
        if (options.check) {
            console.log(
                'bucket: (not configured; set DEPLOYER_RELEASE_BUCKET to publish)'
            )
            console.log(`release: ${local.manifest.release.version}`)
            console.log(`manifest sha256: ${local.canonicalHash}`)
            console.log(`files: ${String(local.files.length)}`)
            console.log(
                `setup UI: ${local.setupUi.uiVersion} (${String(local.setupUi.files.length)} file(s))`
            )
            return
        }
        return fail(
            'Set DEPLOYER_RELEASE_BUCKET (bucket name or s3://bucket/prefix) to publish; use --check to validate only'
        )
    }

    const { bucket, prefix: bucketPrefix } = parseBucket(bucketRaw)
    const releasePrefix = joinKey(
        bucketPrefix,
        options.prefix ??
            process.env.DEPLOYER_RELEASE_PREFIX ??
            `releases/${local.manifest.release.version}`
    )
    const setupUiPrefix = joinKey(
        bucketPrefix,
        options.setupUiPrefix ??
            process.env.DEPLOYER_SETUP_UI_PREFIX ??
            `setup-ui/${local.setupUi.uiVersion}`
    )
    const publicBase = cdnBase ?? s3Url(bucket, '')
    const uploads: Upload[] = local.files.map((file) => ({
        ...file,
        s3: s3Url(bucket, joinKey(releasePrefix, file.name)),
        url: `${publicBase}/${joinKey(releasePrefix, file.name)}`,
    }))
    const setupUiTarget = `${s3Url(bucket, setupUiPrefix)}/`
    const setupUiUrl = `${publicBase}/${setupUiPrefix}/`

    if (cdnBase === undefined) {
        console.warn(
            'warn: DEPLOYER_RELEASE_CDN_URL is unset; URLs in the publication summary are s3://'
        )
    } else {
        const declared = local.manifest.artifacts.setupUi.url.replace(
            /\/+$/,
            ''
        )
        if (declared !== setupUiUrl.replace(/\/+$/, '')) {
            console.warn(
                `warn: the manifest declares setup UI URL '${local.manifest.artifacts.setupUi.url}', but this upload targets '${setupUiUrl}'`
            )
        }
    }

    const sse = nonEmpty(process.env.DEPLOYER_RELEASE_S3_SSE)
    const acl = nonEmpty(process.env.DEPLOYER_RELEASE_S3_ACL)
    const common = [
        '--only-show-errors',
        ...(sse === undefined ? [] : ['--sse', sse]),
        ...(acl === undefined ? [] : ['--acl', acl]),
    ]

    const syncArgs =
        options.setupUiDir === undefined
            ? undefined
            : [
                  's3',
                  'sync',
                  asAbsolute(options.setupUiDir),
                  setupUiTarget,
                  '--delete',
                  '--cache-control',
                  'public, max-age=31536000, immutable',
                  ...common,
              ]

    if (options.check) {
        console.log(`release: ${local.manifest.release.version}`)
        console.log(`manifest sha256: ${local.canonicalHash}`)
        console.log(`files: ${String(uploads.length)}`)
        console.log(
            `setup UI: ${local.setupUi.uiVersion} (${String(local.setupUi.files.length)} file(s))`
        )
        if (syncArgs !== undefined) {
            console.log(`sync: ${syncArgs.join(' ')}`)
        }
        for (const upload of uploads) console.log(`upload: ${upload.s3}`)
        return
    }

    if (options.dryRun) {
        if (syncArgs !== undefined) console.log(`+ aws ${syncArgs.join(' ')}`)
        for (const upload of uploads) {
            console.log(
                `+ aws s3 cp ${upload.path} ${upload.s3} --content-type ${upload.contentType} --cache-control '${upload.cacheControl}' ${common.join(' ')}`
            )
        }
        return
    }

    if (syncArgs !== undefined) {
        console.log(`==> Syncing setup UI to ${setupUiTarget}`)
        runAws(syncArgs)
    }
    for (const upload of uploads) {
        console.log(`==> Uploading ${upload.name}`)
        runAws([
            's3',
            'cp',
            upload.path,
            upload.s3,
            '--content-type',
            upload.contentType,
            '--cache-control',
            upload.cacheControl,
            ...common,
        ])
    }

    const publication = {
        schema: 1,
        publishedAt: new Date().toISOString(),
        version: local.manifest.release.version,
        channel: local.manifest.release.channel,
        bucket,
        prefix: releasePrefix,
        cdnUrl: cdnBase ?? null,
        manifest: {
            url: uploads[0]?.url,
            sha256: local.canonicalHash,
        },
        setupUi: {
            version: local.setupUi.uiVersion,
            prefix: setupUiPrefix,
            url: setupUiUrl,
            files: local.setupUi.files.length,
        },
        files: uploads.map((upload) => ({
            name: upload.name,
            url: upload.url,
            sha256: sha256Hex(readFileSync(upload.path)),
        })),
    }
    const publicationPath = join(local.outDir, 'release-publication.json')
    writeFileSync(publicationPath, `${JSON.stringify(publication, null, 4)}\n`)
    console.log(
        `==> Published ${String(uploads.length)} file(s) to ${s3Url(bucket, releasePrefix)}/`
    )
    console.log(`==> Wrote ${publicationPath}`)
    console.log(`==> Manifest URL: ${uploads[0]?.url ?? '(unknown)'}`)
}

try {
    main(process.argv.slice(2))
} catch (error: unknown) {
    if (error instanceof UsageError) {
        console.error(`publish-release: ${error.message}`)
    } else if (error instanceof Error) {
        console.error(`publish-release: ${error.message}`)
    } else {
        console.error(error)
    }
    process.exit(1)
}
