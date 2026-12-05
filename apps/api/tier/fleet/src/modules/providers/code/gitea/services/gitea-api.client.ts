import z from 'zod/v4'

/**
 * Gitea HTTP API v1 client (`/api/v1/...`).
 *
 * Pure and independent of Effect/Nest: the Effect service in `gitea-api.service.ts` wraps it and
 * maps its typed failures to fleet errors. The token travels only in the `Authorization` header;
 * it is never put in a URL, a result, an error message or a log line.
 *
 * ── BOUNDS ─────────────────────────────────────────────────────────────────
 * One call asks Gitea for ONE page. The page size is clamped to 1..50 (Gitea's own maximum for
 * these endpoints) and the contract exposes `nextPage`, so nothing here enumerates a whole
 * instance. The `X-Total-Count` header, when Gitea sends it, is what proves whether a next page
 * exists; otherwise a full page is treated as "there may be more".
 */

const DEFAULT_TIMEOUT_MS = 10_000
const USER_AGENT = 'deployer-gitea-provider/1.0'
const MAX_LIMIT = 50
const DEFAULT_LIMIT = 20

export type GiteaApiErrorKind =
    'unauthorized' | 'not_found' | 'invalid' | 'unavailable'

/** A typed Gitea failure. `status` is Gitea's HTTP status when there was one. */
export class GiteaApiError extends Error {
    constructor(
        readonly kind: GiteaApiErrorKind,
        message: string,
        readonly status: number | null = null
    ) {
        super(message)
        this.name = 'GiteaApiError'
    }
}

export type GiteaRepositoryView = {
    id: number
    name: string
    fullName: string
    owner: string
    description: string | null
    private: boolean
    defaultBranch: string
    htmlUrl: string
    cloneUrl: string
    sshUrl: string | null
    language: string | null
    updatedAt: string
}

export type GiteaBranchView = {
    name: string
    sha: string
    protected: boolean
}

export type GiteaTagView = {
    name: string
    sha: string
}

export type GiteaPage<T> = {
    items: T[]
    page: number
    limit: number
    nextPage: number | null
    truncated: boolean
}

export type GiteaApiClientConfig = {
    /** The instance root, e.g. `https://gitea.example.com` or a subpath. */
    readonly instanceUrl: string
    readonly token: string
    /** Test seam: a fake server. Production leaves it undefined. */
    readonly fetchImpl?: typeof fetch
    readonly timeoutMs?: number
}

const repositorySchema = z
    .object({
        id: z.number(),
        name: z.string(),
        full_name: z.string().optional(),
        description: z.string().nullable().optional(),
        private: z.boolean().optional(),
        default_branch: z.string().optional(),
        html_url: z.string().optional(),
        clone_url: z.string().optional(),
        ssh_url: z.string().optional(),
        language: z.string().nullable().optional(),
        updated_at: z.string().optional(),
        owner: z.object({ login: z.string().optional() }).optional(),
    })
    .loose()

const branchSchema = z
    .object({
        name: z.string(),
        protected: z.boolean().optional(),
        commit: z
            .object({ id: z.string().optional(), sha: z.string().optional() })
            .optional(),
    })
    .loose()

const tagSchema = z
    .object({
        name: z.string(),
        id: z.string().optional(),
        commit: z
            .object({ id: z.string().optional(), sha: z.string().optional() })
            .optional(),
    })
    .loose()

const userSchema = z
    .object({ login: z.string().min(1), username: z.string().optional() })
    .loose()

function isHttpUrl(value: string): boolean {
    try {
        const url = new URL(value)
        return url.protocol === 'https:' || url.protocol === 'http:'
    } catch {
        return false
    }
}

/** Trailing slashes never change the instance; subpaths are kept (`/gitea`). */
function normalizeInstanceUrl(instanceUrl: string): string {
    const value = instanceUrl.trim().replace(/\/+$/, '')
    if (!isHttpUrl(value)) {
        throw new GiteaApiError(
            'invalid',
            'The Gitea instance URL must be an http(s) URL.'
        )
    }
    return value
}

function isoOrRaw(value: string | undefined): string {
    if (value === undefined) return new Date(0).toISOString()
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? value : date.toISOString()
}

/** Clamp externally supplied paging values; a caller cannot ask for an unbounded page. */
export function boundedGiteaPage(input: {
    page?: number | undefined
    limit?: number | undefined
}): { page: number; limit: number } {
    const page =
        input.page !== undefined &&
        Number.isInteger(input.page) &&
        input.page > 0
            ? input.page
            : 1
    const limit =
        input.limit !== undefined && Number.isInteger(input.limit)
            ? Math.min(Math.max(input.limit, 1), MAX_LIMIT)
            : DEFAULT_LIMIT
    return { page, limit }
}

export class GiteaApiClient {
    private readonly baseUrl: string
    private readonly token: string
    private readonly fetchImpl: typeof fetch
    private readonly timeoutMs: number

    constructor(config: GiteaApiClientConfig) {
        this.baseUrl = `${normalizeInstanceUrl(config.instanceUrl)}/api/v1`
        this.token = config.token
        this.fetchImpl = config.fetchImpl ?? fetch
        this.timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS
    }

    /** `GET /api/v1/user`; the login is what a git-over-HTTP clone authenticates as. */
    async getAuthenticatedUser(): Promise<{ login: string }> {
        const { body } = await this.request('/user')
        const parsed = userSchema.safeParse(body)
        if (!parsed.success) {
            throw new GiteaApiError(
                'invalid',
                'Gitea returned an unexpected authenticated-user response.'
            )
        }
        return { login: parsed.data.login }
    }

    async listRepositories(
        options: { page?: number; limit?: number } = {}
    ): Promise<GiteaPage<GiteaRepositoryView>> {
        const { page, limit } = boundedGiteaPage(options)
        const { body, total } = await this.request('/user/repos', {
            page,
            limit,
        })
        const parsed = z.array(repositorySchema).safeParse(body)
        if (!parsed.success) {
            throw new GiteaApiError(
                'invalid',
                'Gitea returned an unexpected repository list.'
            )
        }
        const items = parsed.data.map((repo) => this.toRepository(repo))
        return this.page(items, page, limit, total)
    }

    async listBranches(
        owner: string,
        repo: string,
        options: { page?: number; limit?: number } = {}
    ): Promise<GiteaPage<GiteaBranchView>> {
        const { page, limit } = boundedGiteaPage(options)
        const { body, total } = await this.request(
            `/repos/${this.segment(owner)}/${this.segment(repo)}/branches`,
            { page, limit }
        )
        const parsed = z.array(branchSchema).safeParse(body)
        if (!parsed.success) {
            throw new GiteaApiError(
                'invalid',
                'Gitea returned an unexpected branch list.'
            )
        }
        const items = parsed.data.map((branch) => ({
            name: branch.name,
            sha: branch.commit?.id ?? branch.commit?.sha ?? '',
            protected: branch.protected === true,
        }))
        return this.page(items, page, limit, total)
    }

    async listTags(
        owner: string,
        repo: string,
        options: { page?: number; limit?: number } = {}
    ): Promise<GiteaPage<GiteaTagView>> {
        const { page, limit } = boundedGiteaPage(options)
        const { body, total } = await this.request(
            `/repos/${this.segment(owner)}/${this.segment(repo)}/tags`,
            { page, limit }
        )
        const parsed = z.array(tagSchema).safeParse(body)
        if (!parsed.success) {
            throw new GiteaApiError(
                'invalid',
                'Gitea returned an unexpected tag list.'
            )
        }
        const items = parsed.data.map((tag) => ({
            name: tag.name,
            sha: tag.commit?.sha ?? tag.commit?.id ?? tag.id ?? '',
        }))
        return this.page(items, page, limit, total)
    }

    private toRepository(
        repo: z.output<typeof repositorySchema>
    ): GiteaRepositoryView {
        const fullName =
            repo.full_name ??
            `${repo.owner?.login ?? ''}/${repo.name}`.replace(/^\/+/, '')
        const slash = fullName.indexOf('/')
        return {
            id: repo.id,
            name: repo.name,
            fullName,
            owner:
                slash < 0
                    ? (repo.owner?.login ?? '')
                    : fullName.slice(0, slash),
            description: repo.description ?? null,
            private: repo.private === true,
            defaultBranch: repo.default_branch ?? 'main',
            htmlUrl: repo.html_url ?? '',
            cloneUrl: repo.clone_url ?? '',
            sshUrl: repo.ssh_url ?? null,
            language: repo.language ?? null,
            updatedAt: isoOrRaw(repo.updated_at),
        }
    }

    private page<T>(
        items: T[],
        page: number,
        limit: number,
        total: number | null
    ): GiteaPage<T> {
        const hasMore =
            total !== null ? page * limit < total : items.length === limit
        return {
            items,
            page,
            limit,
            nextPage: hasMore ? page + 1 : null,
            truncated: hasMore,
        }
    }

    /** Percent-encode one path segment; owner/repo names never smuggle a `/` or query into the URL. */
    private segment(value: string): string {
        const trimmed = value.trim()
        if (trimmed === '') {
            throw new GiteaApiError(
                'invalid',
                'A repository owner and name are required.'
            )
        }
        return encodeURIComponent(trimmed)
    }

    private async request(
        path: string,
        query: { page?: number; limit?: number } = {}
    ): Promise<{ body: unknown; total: number | null }> {
        const url = new URL(`${this.baseUrl}${path}`)
        if (query.page !== undefined) {
            url.searchParams.set('page', String(query.page))
        }
        if (query.limit !== undefined) {
            url.searchParams.set('limit', String(query.limit))
        }

        const controller = new AbortController()
        const timer = setTimeout(() => {
            controller.abort()
        }, this.timeoutMs)
        try {
            const response = await this.fetchImpl(url, {
                method: 'GET',
                headers: {
                    accept: 'application/json',
                    authorization: `token ${this.token}`,
                    'user-agent': USER_AGENT,
                },
                signal: controller.signal,
            })

            if (response.status === 401 || response.status === 403) {
                throw new GiteaApiError(
                    'unauthorized',
                    'Gitea rejected the stored access token.',
                    response.status
                )
            }
            if (response.status === 404) {
                throw new GiteaApiError(
                    'not_found',
                    'Gitea could not find the requested repository or resource.',
                    response.status
                )
            }
            if (!response.ok) {
                throw new GiteaApiError(
                    'unavailable',
                    `Gitea answered HTTP ${String(response.status)}.`,
                    response.status
                )
            }

            let body: unknown
            try {
                body = await response.json()
            } catch {
                throw new GiteaApiError(
                    'invalid',
                    'Gitea returned a response that is not JSON.',
                    response.status
                )
            }

            const rawTotal = response.headers.get('x-total-count')
            const total =
                rawTotal === null || !/^\d+$/.test(rawTotal.trim())
                    ? null
                    : Number(rawTotal)
            return { body, total }
        } catch (cause) {
            if (cause instanceof GiteaApiError) throw cause
            if (cause instanceof Error && cause.name === 'AbortError') {
                throw new GiteaApiError(
                    'unavailable',
                    `Gitea did not answer within ${String(this.timeoutMs)}ms.`
                )
            }
            throw new GiteaApiError(
                'unavailable',
                'Gitea could not be reached.'
            )
        } finally {
            clearTimeout(timer)
        }
    }
}
