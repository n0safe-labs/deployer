import { randomUUID } from 'node:crypto'
import {
    chmod,
    lstat,
    mkdir,
    readFile,
    rename,
    rm,
    stat,
    unlink,
    writeFile,
} from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { Context, Effect } from 'effect'

import { nonEmptyString } from '@n0safe-labs/type-guards'

import {
    CliAuthError,
    CliConfigError,
    CliError,
} from '../runtime/output-errors/errors'

export type TokenKind = 'session' | 'api_token'
export type CredentialSource = 'flag' | 'env' | 'profile' | 'default'

export type StoredCredential = {
    /** Normalised origin, no trailing slash. */
    readonly apiUrl: string
    readonly token: string
    readonly tokenKind: TokenKind
    readonly obtainedVia: 'device' | 'migrated'
    readonly loggedInAt: string
    readonly expiresAt?: string
    readonly actor?: {
        readonly id: string
        readonly email: string
        readonly role: string
    }
}

export type CredentialFile = {
    readonly version: 2
    readonly defaultProfile: string
    readonly profiles: Record<string, StoredCredential>
}

export type ResolvedCredential = {
    readonly apiUrl: string
    readonly profile: string | null
    readonly credential: StoredCredential | null
    readonly source: CredentialSource
}

export type CredentialInspection = {
    readonly path: string
    readonly exists: boolean
    readonly profiles: number
    readonly secure: boolean
}

export type ResolveCredentialOptions = {
    readonly apiUrl?: string
    readonly profile?: string
    readonly requireCredential?: boolean
}

export type CredentialStoreShape = {
    readonly path: string
    readonly load: () => Effect.Effect<CredentialFile | null, CliError>
    readonly save: (
        credential: StoredCredential,
        profile?: string
    ) => Effect.Effect<{ profile: string; file: CredentialFile }, CliError>
    readonly remove: (
        profile: string
    ) => Effect.Effect<{ removed: boolean; file: CredentialFile }, CliError>
    readonly removeOrigin: (
        apiUrl: string
    ) => Effect.Effect<
        { removed: readonly string[]; file: CredentialFile },
        CliError
    >
    readonly resolve: (
        options?: ResolveCredentialOptions
    ) => Effect.Effect<ResolvedCredential, CliError>
    readonly inspect: () => Effect.Effect<CredentialInspection>
}

export type CredentialStoreOptions = {
    readonly path: string
    readonly env: NodeJS.ProcessEnv
    readonly defaultApiUrl: string
}

/** `https://api.example.com/` → `https://api.example.com`. */
export function normaliseOrigin(apiUrl: string): string {
    const url = new URL(apiUrl)
    return url.origin
}

/** A readable default profile name derived from the origin. */
export function profileNameForOrigin(apiUrl: string): string {
    const url = new URL(apiUrl)
    const host = url.hostname.replace(/\./g, '-').toLowerCase()
    const port = url.port.length > 0 ? `-${url.port}` : ''
    const name = `${host}${port}`
        .replace(/[^a-z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 32)
    return name.length > 0 ? name : 'default'
}

export function credentialPath(configDir: string): string {
    return join(configDir, 'credentials.json')
}

class CredentialStoreImpl implements CredentialStoreShape {
    readonly path: string

    constructor(private readonly options: CredentialStoreOptions) {
        this.path = options.path
    }

    load(): ReturnType<CredentialStoreShape['load']> {
        return Effect.tryPromise({
            try: async () => readCredentialFile(this.path),
            catch: (cause) =>
                new CliError({
                    code: 'CREDENTIAL_FILE_INVALID',
                    exitCode: 1,
                    reason:
                        cause instanceof Error
                            ? cause.message
                            : 'the credential file could not be read',
                    cause,
                }),
        })
    }

    save(
        credential: StoredCredential,
        profile?: string
    ): ReturnType<CredentialStoreShape['save']> {
        return Effect.gen({ self: this }, function* () {
            const current = yield* this.load()
            const name = profile ?? profileNameForOrigin(credential.apiUrl)
            const file: CredentialFile = {
                version: 2,
                defaultProfile: current?.defaultProfile ?? name,
                profiles: {
                    ...(current?.profiles ?? {}),
                    [name]: {
                        ...credential,
                        apiUrl: normaliseOrigin(credential.apiUrl),
                    },
                },
            }
            yield* writeCredentialFileEffect(this.path, file)
            return { profile: name, file }
        })
    }

    remove(profile: string): ReturnType<CredentialStoreShape['remove']> {
        return Effect.gen({ self: this }, function* () {
            const current = yield* this.load()
            if (current?.profiles[profile] === undefined) {
                return {
                    removed: false,
                    file: current ?? emptyCredentialFile(),
                }
            }
            const profiles = Object.fromEntries(
                Object.entries(current.profiles).filter(
                    ([name]) => name !== profile
                )
            )
            const remaining = Object.keys(profiles)
            if (remaining.length === 0) {
                yield* deleteCredentialFileEffect(this.path)
                return { removed: true, file: emptyCredentialFile() }
            }
            const file: CredentialFile = {
                version: 2,
                defaultProfile:
                    current.defaultProfile === profile
                        ? (remaining[0] ?? profile)
                        : current.defaultProfile,
                profiles,
            }
            yield* writeCredentialFileEffect(this.path, file)
            return { removed: true, file }
        })
    }

    removeOrigin(
        apiUrl: string
    ): ReturnType<CredentialStoreShape['removeOrigin']> {
        return Effect.gen({ self: this }, function* () {
            const current = yield* this.load()
            const origin = normaliseOrigin(apiUrl)
            if (current === null) {
                return { removed: [], file: emptyCredentialFile() }
            }
            const removed = Object.entries(current.profiles)
                .filter(([, credential]) => credential.apiUrl === origin)
                .map(([name]) => name)
            if (removed.length === 0) {
                return { removed, file: current }
            }
            const profiles: Record<string, StoredCredential> =
                Object.fromEntries(
                    Object.entries(current.profiles).filter(
                        ([name]) => !removed.includes(name)
                    )
                )
            const remaining = Object.keys(profiles)
            if (remaining.length === 0) {
                yield* deleteCredentialFileEffect(this.path)
                return { removed, file: emptyCredentialFile() }
            }
            const file: CredentialFile = {
                version: 2,
                defaultProfile:
                    current.defaultProfile in profiles
                        ? current.defaultProfile
                        : (remaining[0] ?? current.defaultProfile),
                profiles,
            }
            yield* writeCredentialFileEffect(this.path, file)
            return { removed, file }
        })
    }

    resolve(
        options: ResolveCredentialOptions = {}
    ): ReturnType<CredentialStoreShape['resolve']> {
        return Effect.gen({ self: this }, function* () {
            const file = yield* this.load()
            const explicitProfile =
                nonEmpty(options.profile) ??
                nonEmpty(this.options.env.DEPLOYER_PROFILE)
            const selectedProfile = explicitProfile ?? file?.defaultProfile
            const selected =
                selectedProfile === undefined || file === null
                    ? undefined
                    : file.profiles[selectedProfile]

            const envApi = nonEmpty(this.options.env.DEPLOYER_API_URL)
            const rawApi =
                options.apiUrl ??
                envApi ??
                selected?.apiUrl ??
                this.options.defaultApiUrl
            const apiUrl = normaliseOrigin(rawApi)
            const source: CredentialSource =
                options.apiUrl !== undefined
                    ? 'flag'
                    : envApi !== undefined
                      ? 'env'
                      : selected !== undefined
                        ? 'profile'
                        : 'default'

            if (explicitProfile !== undefined && selected !== undefined) {
                if (selected.apiUrl !== apiUrl) {
                    return yield* Effect.fail(
                        new CliConfigError(
                            `profile "${explicitProfile}" is for ${selected.apiUrl}, not ${apiUrl}`
                        )
                    )
                }
            }

            let profile: string | null = null
            if (explicitProfile !== undefined && selected !== undefined) {
                profile = explicitProfile
            } else {
                const matching =
                    file === null
                        ? []
                        : Object.entries(file.profiles).filter(
                              ([, credential]) => credential.apiUrl === apiUrl
                          )
                if (matching.length === 1 && matching[0] !== undefined) {
                    profile = matching[0][0]
                } else if (
                    file !== null &&
                    file.profiles[file.defaultProfile]?.apiUrl === apiUrl
                ) {
                    profile = file.defaultProfile
                }
            }

            const envToken = nonEmpty(this.options.env.DEPLOYER_TOKEN)
            const credential: StoredCredential | null =
                envToken !== undefined
                    ? {
                          apiUrl,
                          token: envToken,
                          tokenKind: 'api_token',
                          obtainedVia: 'migrated',
                          loggedInAt: '',
                      }
                    : profile !== null && file !== null
                      ? (file.profiles[profile] ?? null)
                      : null

            if (credential === null && options.requireCredential !== false) {
                return yield* Effect.fail(
                    new CliAuthError(
                        `Not logged in to ${apiUrl}.`,
                        `Run \`deployer login --api ${apiUrl}\`.`
                    )
                )
            }

            return { apiUrl, profile, credential, source }
        })
    }

    inspect(): Effect.Effect<CredentialInspection> {
        return Effect.tryPromise({
            try: async () => {
                const info = await stat(this.path).catch(() => null)
                if (info === null) {
                    return {
                        path: this.path,
                        exists: false,
                        profiles: 0,
                        secure: true,
                    }
                }
                const file = await readCredentialFile(this.path).catch(
                    () => null
                )
                return {
                    path: this.path,
                    exists: true,
                    profiles:
                        file === null ? 0 : Object.keys(file.profiles).length,
                    secure: (info.mode & 0o077) === 0,
                }
            },
            catch: () => ({
                path: this.path,
                exists: false,
                profiles: 0,
                secure: false,
            }),
        }).pipe(
            Effect.catch(() =>
                Effect.succeed({
                    path: this.path,
                    exists: false,
                    profiles: 0,
                    secure: false,
                })
            )
        )
    }
}

export class CredentialStore extends Context.Service<
    CredentialStore,
    CredentialStoreShape
>()('cli/CredentialStore') {
    static readonly live = CredentialStoreImpl
}

function emptyCredentialFile(): CredentialFile {
    return { version: 2, defaultProfile: 'default', profiles: {} }
}

const nonEmpty = (value: string | undefined): string | undefined =>
    nonEmptyString(value) ?? undefined

async function readCredentialFile(
    path: string
): Promise<CredentialFile | null> {
    const raw = await readFile(path, 'utf8').catch((error: unknown) => {
        if (
            typeof error === 'object' &&
            error !== null &&
            'code' in error &&
            (error as { code?: string }).code === 'ENOENT'
        ) {
            return null
        }
        throw error
    })
    if (raw === null) return null
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) {
        throw new Error('credentials file is not an object')
    }

    const record = parsed as Record<string, unknown>
    if (record.version === 2 && typeof record.profiles === 'object') {
        return parsed as CredentialFile
    }

    // v1 (`{ apiUrl, token?, cookie?, loggedInAt }`) is migrated in memory.
    const apiUrl = typeof record.apiUrl === 'string' ? record.apiUrl : null
    const token = typeof record.token === 'string' ? record.token : null
    if (apiUrl === null || token === null) return emptyCredentialFile()
    const origin = normaliseOrigin(apiUrl)
    const profile = profileNameForOrigin(origin)
    return {
        version: 2,
        defaultProfile: profile,
        profiles: {
            [profile]: {
                apiUrl: origin,
                token,
                tokenKind: 'session',
                obtainedVia: 'migrated',
                loggedInAt:
                    typeof record.loggedInAt === 'string'
                        ? record.loggedInAt
                        : new Date(0).toISOString(),
            },
        },
    }
}

function writeCredentialFileEffect(
    path: string,
    file: CredentialFile
): Effect.Effect<void, CliError> {
    return Effect.tryPromise({
        try: () => writeCredentialFile(path, file),
        catch: (cause) =>
            new CliError({
                code: 'CREDENTIAL_WRITE_FAILED',
                exitCode: 1,
                reason:
                    cause instanceof Error
                        ? cause.message
                        : 'the credential file could not be written',
                cause,
            }),
    })
}

async function writeCredentialFile(
    path: string,
    file: CredentialFile
): Promise<void> {
    const directory = dirname(path)
    await mkdir(directory, { recursive: true, mode: 0o700 })

    const target = await lstat(path).catch(() => null)
    if (target?.isSymbolicLink() === true) {
        throw new Error(`refusing to write credentials through symlink ${path}`)
    }

    const temporary = join(
        directory,
        `.credentials.${String(process.pid)}.${randomUUID()}.tmp`
    )
    const temporaryInfo = await lstat(temporary).catch(() => null)
    if (temporaryInfo?.isSymbolicLink() === true) {
        throw new Error(
            `refusing to write credentials through symlink ${temporary}`
        )
    }

    try {
        await writeFile(temporary, `${JSON.stringify(file, null, 2)}\n`, {
            encoding: 'utf8',
            mode: 0o600,
            flag: 'wx',
        })
        await chmod(temporary, 0o600)
        await rename(temporary, path)
        await chmod(path, 0o600)
    } finally {
        await rm(temporary, { force: true }).catch(() => undefined)
    }
}

function deleteCredentialFileEffect(
    path: string
): Effect.Effect<void, CliError> {
    return Effect.tryPromise({
        try: async () => {
            await unlink(path).catch((error: unknown) => {
                if (
                    typeof error === 'object' &&
                    error !== null &&
                    'code' in error &&
                    (error as { code?: string }).code === 'ENOENT'
                ) {
                    return
                }
                throw error
            })
        },
        catch: (cause) =>
            new CliError({
                code: 'CREDENTIAL_DELETE_FAILED',
                exitCode: 1,
                reason:
                    cause instanceof Error
                        ? cause.message
                        : 'the credential file could not be removed',
                cause,
            }),
    })
}
