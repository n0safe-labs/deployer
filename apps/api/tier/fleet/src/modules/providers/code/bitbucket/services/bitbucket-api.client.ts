import z from 'zod/v4'

/**
 * Bitbucket Cloud REST API 2.0 client.
 *
 * Pure and independent of Effect/Nest: the Effect service in
 * `bitbucket-api.service.ts` wraps it and maps its typed failures to fleet
 * errors. The token travels only in the `Authorization` header; it is never put
 * in a URL, a result, an error message or a log line.
 *
 * ── PAGINATION IS BOUNDED ──────────────────────────────────────────────────
 * Bitbucket answers one page per request. `boundedBitbucketPage` clamps the
 * caller's `page`/`limit`, and the `next` URL is validated against the API
 * origin before it is read. Methods that must enumerate (the changed-file
 * diffstat used by watch-path gating) stop after `maxPages`/`maxItems` and
 * report `truncated` instead of walking a huge repository forever.
 */

const DEFAULT_BASE_URL = 'https://api.bitbucket.org/2.0'
const DEFAULT_TIMEOUT_MS = 10_000
const DEFAULT_MAX_PAGES = 10
const DEFAULT_MAX_ITEMS = 1_000
const MAX_LIMIT = 100
const USER_AGENT = 'deployer-bitbucket-provider/1.0'

export type BitbucketApiErrorKind =
    'unauthorized' | 'not_found' | 'invalid' | 'unavailable'

/** A typed Bitbucket failure. `status` is Bitbucket's HTTP status when there was one. */
export class BitbucketApiError extends Error {
    constructor(
        readonly kind: BitbucketApiErrorKind,
        message: string,
        readonly status: number | null = null
    ) {
        super(message)
        this.name = 'BitbucketApiError'
    }
}

export type BitbucketWorkspaceView = {
    uuid: string
    slug: string
    name: string
}

export type BitbucketRepositoryView = {
    uuid: string
    slug: string
    name: string
    fullName: string
    workspace: string
    description: string | null
    private: boolean
    defaultBranch: string
    htmlUrl: string
    cloneUrl: string
    language: string | null
    updatedAt: string
}

export type BitbucketBranchView = {
    name: string
    sha: string
    isDefault: boolean
}

export type BitbucketTagView = {
    name: string
    sha: string
}

export type BitbucketPage<T> = {
    items: T[]
    page: number
    limit: number
    nextPage: number | null
    truncated: boolean
}

/** The credential an account authenticates its REST calls with. */
export type BitbucketApiAuth =
    | {
          readonly kind: 'basic'
          readonly username: string
          readonly password: string
      }
    | { readonly kind: 'bearer'; readonly token: string }

export type BitbucketAccountCredentials = {
    readonly workspace: string
    readonly username: string | null
    /** `app_password` or `access_token`. */
    readonly authType: string
    readonly accessToken: string
}

export type BitbucketApiClientConfig = {
    /** Test seam: a fake API root. Production leaves the default. */
    readonly baseUrl?: string
    readonly auth: BitbucketApiAuth
    readonly fetchImpl?: typeof fetch
    readonly timeoutMs?: number
    readonly maxPages?: number
    readonly maxItems?: number
}

const workspaceSchema = z
    .object({
        uuid: z.string().optional(),
        slug: z.string(),
        name: z.string().optional(),
    })
    .loose()

const repositorySchema = z
    .object({
        uuid: z.string().optional(),
        slug: z.string(),
        name: z.string().optional(),
        full_name: z.string().optional(),
        description: z.string().nullable().optional(),
        is_private: z.boolean().optional(),
        mainbranch: z
            .object({ name: z.string().optional() })
            .nullable()
            .optional(),
        language: z.string().nullable().optional(),
        updated_on: z.string().optional(),
        links: z
            .object({
                html: z.object({ href: z.string().optional() }).optional(),
                clone: z
                    .array(
                        z
                            .object({
                                name: z.string().optional(),
                                href: z.string().optional(),
                            })
                            .loose()
                    )
                    .optional(),
            })
            .loose()
            .optional(),
        workspace: z
            .object({ slug: z.string().optional() })
            .nullable()
            .optional(),
    })
    .loose()

const branchSchema = z
    .object({
        name: z.string(),
        target: z.object({ hash: z.string().optional() }).nullable().optional(),
    })
    .loose()

const tagSchema = z
    .object({
        name: z.string(),
        target: z.object({ hash: z.string().optional() }).nullable().optional(),
    })
    .loose()

const pageSchema = z
    .object({
        values: z.array(z.unknown()),
        next: z.string().optional(),
        page: z.number().optional(),
        pagelen: z.number().optional(),
        size: z.number().optional(),
    })
    .loose()

/** Clamp externally supplied paging values; a caller cannot ask for an unbounded page. */
export function boundedBitbucketPage(input: {
    page?: number | undefined
    limit?: number | undefined
}): { page: number; limit: number } {
    const page =
        input.page !== undefined &&
        Number.isInteger(input.page) &&
        input.page > 0
            ? Math.min(input.page, 10_000)
            : 1
    const limit =
        input.limit !== undefined && Number.isInteger(input.limit)
            ? Math.min(Math.max(input.limit, 1), MAX_LIMIT)
            : 50
    return { page, limit }
}

/** `https://bitbucket.org/acme/api(.git)` / `git@bitbucket.org:acme/api.git` → workspace + slug. */
export function bitbucketCloneCoordinates(
    repositoryUrl: string
): { workspace: string; slug: string } | null {
    const value = repositoryUrl.trim()
    const https =
        /^https?:\/\/bitbucket\.org\/([^/]+)\/([^/?#]+?)(?:\.git)?\/?$/i.exec(
            value
        )
    if (https) {
        const workspace = https[1]
        const slug = https[2]
        return workspace !== undefined && slug !== undefined
            ? {
                  workspace: workspace.toLowerCase(),
                  slug: slug.replace(/\.git$/i, ''),
              }
            : null
    }
    const ssh = /^git@bitbucket\.org:([^/]+)\/([^/?#]+?)(?:\.git)?$/i.exec(
        value
    )
    if (ssh) {
        const workspace = ssh[1]
        const slug = ssh[2]
        return workspace !== undefined && slug !== undefined
            ? {
                  workspace: workspace.toLowerCase(),
                  slug: slug.replace(/\.git$/i, ''),
              }
            : null
    }
    return null
}

/** The canonical anonymous HTTPS clone URL for a repository. */
export function bitbucketCloneUrl(workspace: string, slug: string): string {
    return `https://bitbucket.org/${encodeURIComponent(
        workspace
    )}/${encodeURIComponent(slug)}.git`
}

/**
 * The git username the stored secret authenticates as:
 *   - an access token uses the documented static `x-token-auth`;
 *   - an app password uses the account's Bitbucket username.
 */
export function bitbucketGitUsername(
    account: Pick<BitbucketAccountCredentials, 'authType' | 'username'>
): string {
    if (account.authType === 'access_token') return 'x-token-auth'
    return account.username ?? 'x-token-auth'
}

/** The REST auth for an account: Basic for a password, Bearer for an access token. */
export function bitbucketApiAuth(
    account: BitbucketAccountCredentials
): BitbucketApiAuth {
    if (account.authType === 'access_token') {
        return { kind: 'bearer', token: account.accessToken }
    }
    return {
        kind: 'basic',
        username: account.username ?? '',
        password: account.accessToken,
    }
}

function isHttpUrl(value: string): boolean {
    try {
        const url = new URL(value)
        return url.protocol === 'https:' || url.protocol === 'http:'
    } catch {
        return false
    }
}

function normalizeBaseUrl(baseUrl: string | undefined): string {
    const value = (baseUrl ?? DEFAULT_BASE_URL).trim().replace(/\/+$/, '')
    if (!isHttpUrl(value)) {
        throw new BitbucketApiError(
            'invalid',
            'The Bitbucket API base URL must be an http(s) URL.'
        )
    }
    return value
}

function isoOrRaw(value: string | undefined): string {
    if (value === undefined) return new Date(0).toISOString()
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? value : date.toISOString()
}

function segment(value: string): string {
    const trimmed = value.trim()
    if (trimmed === '') {
        throw new BitbucketApiError(
            'invalid',
            'A Bitbucket workspace and repository slug are required.'
        )
    }
    return encodeURIComponent(trimmed)
}

function pageOfNext(
    next: string | undefined,
    currentPage: number,
    baseUrl: string
): { nextPage: number | null } {
    if (next === undefined || next.trim() === '') return { nextPage: null }
    try {
        const nextUrl = new URL(next, `${baseUrl}/`)
        const origin = new URL(baseUrl).origin
        // A next link must stay on the configured API origin: a hostile or
        // misconfigured `next` cannot redirect the stored credential elsewhere.
        if (nextUrl.origin !== origin) return { nextPage: null }
        const page = Number(nextUrl.searchParams.get('page'))
        return {
            nextPage:
                Number.isInteger(page) && page > currentPage
                    ? page
                    : currentPage + 1,
        }
    } catch {
        return { nextPage: null }
    }
}

export class BitbucketApiClient {
    private readonly baseUrl: string
    private readonly auth: BitbucketApiAuth
    private readonly fetchImpl: typeof fetch
    private readonly timeoutMs: number
    private readonly maxPages: number
    private readonly maxItems: number

    constructor(config: BitbucketApiClientConfig) {
        this.baseUrl = normalizeBaseUrl(config.baseUrl)
        this.auth = config.auth
        this.fetchImpl = config.fetchImpl ?? fetch
        this.timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS
        this.maxPages = config.maxPages ?? DEFAULT_MAX_PAGES
        this.maxItems = config.maxItems ?? DEFAULT_MAX_ITEMS
    }

    /** `GET /2.0/user` — the account's display name, when the token can read it. */
    async getAuthenticatedUser(): Promise<{
        displayName: string
        username: string
    }> {
        const body = await this.request('/user')
        const parsed = z
            .object({
                display_name: z.string().optional(),
                username: z.string().optional(),
                nickname: z.string().optional(),
            })
            .loose()
            .safeParse(body)
        if (!parsed.success) {
            throw new BitbucketApiError(
                'invalid',
                'Bitbucket returned an unexpected authenticated-user response.'
            )
        }
        return {
            displayName: parsed.data.display_name ?? parsed.data.nickname ?? '',
            username: parsed.data.username ?? parsed.data.nickname ?? '',
        }
    }

    async getWorkspace(workspace: string): Promise<BitbucketWorkspaceView> {
        const body = await this.request(`/workspaces/${segment(workspace)}`)
        const parsed = workspaceSchema.safeParse(body)
        if (!parsed.success) {
            throw new BitbucketApiError(
                'invalid',
                'Bitbucket returned an unexpected workspace response.'
            )
        }
        return this.toWorkspace(parsed.data)
    }

    async listWorkspaces(
        options: { page?: number; limit?: number } = {}
    ): Promise<BitbucketPage<BitbucketWorkspaceView>> {
        const { page, limit } = boundedBitbucketPage(options)
        const { body } = await this.requestPage('/workspaces', page, limit)
        return this.toPage(body, page, limit, workspaceSchema, (value) =>
            this.toWorkspace(value)
        )
    }

    async listRepositories(
        workspace: string,
        options: { page?: number; limit?: number } = {}
    ): Promise<BitbucketPage<BitbucketRepositoryView>> {
        const { page, limit } = boundedBitbucketPage(options)
        const { body } = await this.requestPage(
            `/repositories/${segment(workspace)}`,
            page,
            limit
        )
        return this.toPage(body, page, limit, repositorySchema, (value) =>
            this.toRepository(value, workspace)
        )
    }

    async listBranches(
        workspace: string,
        repo: string,
        options: {
            page?: number
            limit?: number
            defaultBranch?: string | null
        } = {}
    ): Promise<BitbucketPage<BitbucketBranchView>> {
        const { page, limit } = boundedBitbucketPage(options)
        const { body } = await this.requestPage(
            `/repositories/${segment(workspace)}/${segment(repo)}/refs/branches`,
            page,
            limit
        )
        return this.toPage(body, page, limit, branchSchema, (value) => ({
            name: value.name,
            sha: value.target?.hash ?? '',
            isDefault:
                options.defaultBranch !== undefined &&
                options.defaultBranch !== null &&
                value.name === options.defaultBranch,
        }))
    }

    async listTags(
        workspace: string,
        repo: string,
        options: { page?: number; limit?: number } = {}
    ): Promise<BitbucketPage<BitbucketTagView>> {
        const { page, limit } = boundedBitbucketPage(options)
        const { body } = await this.requestPage(
            `/repositories/${segment(workspace)}/${segment(repo)}/refs/tags`,
            page,
            limit
        )
        return this.toPage(body, page, limit, tagSchema, (value) => ({
            name: value.name,
            sha: value.target?.hash ?? '',
        }))
    }

    /**
     * The files a push touched, read from Bitbucket's diffstat endpoint.
     * Bounded by `maxPages`/`maxItems`: a huge or truncated diff reports
     * `truncated: true` rather than paging forever during a webhook.
     */
    async listChangedFiles(
        workspace: string,
        repo: string,
        from: string,
        to: string
    ): Promise<{ files: string[]; truncated: boolean }> {
        if (from.trim() === '' || to.trim() === '') {
            return { files: [], truncated: false }
        }
        const files = new Set<string>()
        let page = 1
        let truncated = false
        while (page <= this.maxPages && files.size < this.maxItems) {
            const { body } = await this.requestPage(
                `/repositories/${segment(workspace)}/${segment(
                    repo
                )}/diffstat/${encodeURIComponent(from)}..${encodeURIComponent(
                    to
                )}`,
                page,
                100
            )
            const parsed = pageSchema.safeParse(body)
            if (!parsed.success) {
                throw new BitbucketApiError(
                    'invalid',
                    'Bitbucket returned an unexpected diffstat response.'
                )
            }
            const values = parsed.data.values
            for (const raw of values) {
                const entry = z
                    .object({
                        old: z
                            .object({ path: z.string().optional() })
                            .nullable()
                            .optional(),
                        new: z
                            .object({ path: z.string().optional() })
                            .nullable()
                            .optional(),
                    })
                    .loose()
                    .safeParse(raw)
                if (!entry.success) continue
                const path = entry.data.new?.path ?? entry.data.old?.path
                if (typeof path === 'string' && path !== '') files.add(path)
                if (files.size >= this.maxItems) {
                    truncated = true
                    break
                }
            }
            const { nextPage } = pageOfNext(
                parsed.data.next,
                page,
                this.baseUrl
            )
            if (nextPage === null) break
            if (page >= this.maxPages) {
                truncated = true
                break
            }
            page = nextPage
        }
        return { files: [...files], truncated }
    }

    private toWorkspace(
        value: z.output<typeof workspaceSchema>
    ): BitbucketWorkspaceView {
        return {
            uuid: value.uuid ?? '',
            slug: value.slug,
            name: value.name ?? value.slug,
        }
    }

    private toRepository(
        value: z.output<typeof repositorySchema>,
        requestedWorkspace: string
    ): BitbucketRepositoryView {
        const workspace = (
            value.workspace?.slug ??
            value.full_name?.split('/')[0] ??
            requestedWorkspace
        )
            .trim()
            .toLowerCase()
        const fullName =
            value.full_name ??
            `${requestedWorkspace}/${value.slug}`.replace(/^\/+/, '')
        const cloneHttps = value.links?.clone?.find(
            (entry) => entry.name === 'https'
        )?.href
        const htmlUrl =
            value.links?.html?.href ??
            `https://bitbucket.org/${workspace}/${value.slug}`
        return {
            uuid: value.uuid ?? '',
            slug: value.slug,
            name: value.name ?? value.slug,
            fullName,
            workspace,
            description: value.description ?? null,
            private: value.is_private === true,
            defaultBranch: value.mainbranch?.name ?? 'main',
            htmlUrl,
            cloneUrl: cloneHttps ?? bitbucketCloneUrl(workspace, value.slug),
            language: value.language ?? null,
            updatedAt: isoOrRaw(value.updated_on),
        }
    }

    private toPage<T, S>(
        body: unknown,
        page: number,
        limit: number,
        schema: z.ZodType<S>,
        map: (value: S) => T
    ): BitbucketPage<T> {
        const parsed = pageSchema.safeParse(body)
        if (!parsed.success) {
            throw new BitbucketApiError(
                'invalid',
                'Bitbucket returned an unexpected list response.'
            )
        }
        const items: T[] = []
        for (const raw of parsed.data.values) {
            const value = schema.safeParse(raw)
            if (value.success) items.push(map(value.data))
        }
        const { nextPage } = pageOfNext(parsed.data.next, page, this.baseUrl)
        return {
            items,
            page: parsed.data.page ?? page,
            limit: parsed.data.pagelen ?? limit,
            nextPage,
            truncated: nextPage !== null,
        }
    }

    private async requestPage(
        path: string,
        page: number,
        limit: number
    ): Promise<{ body: unknown }> {
        const query = `?pagelen=${String(limit)}&page=${String(page)}`
        return { body: await this.request(`${path}${query}`) }
    }

    private async request(path: string): Promise<unknown> {
        const url = new URL(`${this.baseUrl}${path}`)
        const controller = new AbortController()
        const timer = setTimeout(() => {
            controller.abort()
        }, this.timeoutMs)
        try {
            const response = await this.fetchImpl(url, {
                method: 'GET',
                headers: {
                    accept: 'application/json',
                    authorization:
                        this.auth.kind === 'bearer'
                            ? `Bearer ${this.auth.token}`
                            : `Basic ${Buffer.from(
                                  `${this.auth.username}:${this.auth.password}`
                              ).toString('base64')}`,
                    'user-agent': USER_AGENT,
                },
                signal: controller.signal,
            })

            if (response.status === 401 || response.status === 403) {
                throw new BitbucketApiError(
                    'unauthorized',
                    'Bitbucket rejected the stored credential.',
                    response.status
                )
            }
            if (response.status === 404) {
                throw new BitbucketApiError(
                    'not_found',
                    'Bitbucket could not find the requested workspace, repository or resource.',
                    response.status
                )
            }
            if (!response.ok) {
                throw new BitbucketApiError(
                    'unavailable',
                    `Bitbucket answered HTTP ${String(response.status)}.`,
                    response.status
                )
            }

            try {
                return await response.json()
            } catch {
                throw new BitbucketApiError(
                    'invalid',
                    'Bitbucket returned a response that is not JSON.',
                    response.status
                )
            }
        } catch (cause) {
            if (cause instanceof BitbucketApiError) throw cause
            if (cause instanceof Error && cause.name === 'AbortError') {
                throw new BitbucketApiError(
                    'unavailable',
                    `Bitbucket did not answer within ${String(this.timeoutMs)}ms.`
                )
            }
            throw new BitbucketApiError(
                'unavailable',
                'Bitbucket could not be reached.'
            )
        } finally {
            clearTimeout(timer)
        }
    }
}
