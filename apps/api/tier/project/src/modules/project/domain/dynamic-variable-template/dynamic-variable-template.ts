/**
 * DYNAMIC VARIABLE TEMPLATES — the `${ … }` grammar and its resolution.
 *
 * A dynamic environment variable stores a TEMPLATE instead of a value. Two token
 * families exist in the product and they run at different times, so this module
 * owns only the ones it can answer from the SAME (service, environment) scope:
 *
 *   `${KEY}`                  this service's effective value (`env.KEY` is the same)
 *   `${secrets.KEY}`          same lookup, but the reference is secret material
 *   `${project.KEY}`          the project's `defaultEnvironmentVariables`
 *   `${dep.<service>.KEY}`    a declared dependency's value
 *   `${<service>.KEY}`        same, only when `<service>` is a declared dependency
 *
 * EVERY other token is FOREIGN: `${deployer.PUBLIC_URL}`, `${SELF.URL}`,
 * `${services.api.INTERNAL_URL}`, a two-segment token whose first segment is not
 * a declared dependency, a 4+-segment path, and so on. `resolveBuiltinVariables`
 * completes those at deploy time, after this module has persisted a value, so a
 * foreign token is copied byte-for-byte into the result and never listed as a
 * reference. A template may mix both families.
 *
 * Both `${X}` and `${{X}}` are accepted. The platform's existing token regex
 * (`deployer-variables.ts`) accepts both, and the editor already writes the
 * single-brace form; refusing either would reject templates the product accepts.
 *
 * PURE ON PURPOSE: the input is values and the output is a value — no IO, no
 * clock, no database. The caller decides where each scope value came from, when
 * to persist the result, and how to mask it. The plaintext of a resolved secret
 * IS returned to the caller (`value`): the caller stores it encrypted and is the
 * only layer allowed to see it. This module never masks and never renders.
 *
 * Resolution is all-or-nothing per row for OWNED tokens. A missing reference or a
 * cycle fails the row with a sentence naming the variable and the offending
 * token/cycle — never a blank string and never a partially substituted guess.
 * Foreign tokens are not a failure: they are somebody else's job.
 */

export type DynamicReferenceType =
    'project' | 'service' | 'environment' | 'database'

/** Mirrors `environment_variables.references` exactly. */
export type DynamicVariableReference = {
    type: DynamicReferenceType
    id: string
    property: string
    path?: string
}

export type TemplateToken = {
    /** The exact matched text, e.g. `${ api.url }` or `${{api.url}}`. */
    raw: string
    /**
     * Which scope the token names. `foreign` means the token belongs to the
     * deploy-time builtin resolver: keep it verbatim, do not reference it.
     */
    scope: 'self' | 'project' | 'service' | 'foreign'
    /** For `scope: 'service'`: the service name. Undefined otherwise. */
    service?: string
    /**
     * The variable key (self/project) or the dependency field (service, e.g.
     * `url`). For `scope: 'foreign'`: the path as written.
     */
    key: string
    /** Written through `secrets.` — secret even if the target row is not flagged. */
    explicitSecret: boolean
    /** Offsets in the template, for editor highlighting. */
    start: number
    end: number
}

export type TemplateScopeValue = {
    value: string
    isSecret: boolean
    /** The row id when the value came from a stored row, for the reference list. */
    id?: string
}

export type TemplateScope = {
    /** Effective same-scope values for one service in one environment. */
    self: ReadonlyMap<string, TemplateScopeValue>
    /** `projects.settings.defaultEnvironmentVariables`. */
    project: ReadonlyMap<string, TemplateScopeValue>
    /**
     * DECLARED dependency services by NAME. Drives both the lookup and the
     * ownership of the two-segment `<service>.KEY` form: an undeclared service
     * makes that token FOREIGN, not a failure (the deploy-time pass may still
     * know it, e.g. `${services.api.INTERNAL_URL}`).
     */
    services: ReadonlyMap<string, ReadonlyMap<string, TemplateScopeValue>>
    /** Fallback id for a self reference whose value has no row id. */
    environmentId?: string
    projectId?: string
    /** Dependency service name → service id, for the persisted reference. */
    serviceIds?: ReadonlyMap<string, string>
}

export type TemplateResolution =
    | {
          status: 'resolved'
          value: string
          /** True when any referenced value is secret or any token used `secrets.`. */
          secret: boolean
          references: DynamicVariableReference[]
      }
    | {
          status: 'failed'
          /** A sentence naming the variable and the failing token/cycle. */
          error: string
          references: DynamicVariableReference[]
      }

/** The platform's token regex, restricted to characters a path may contain. */
const TOKEN_PATTERN = /\$(?:\{\{|\{)\s*([A-Za-z0-9_.-]+)\s*(?:\}\}|\})/g
const OPEN = '${'
const NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/

/**
 * Builtin families that `resolveBuiltinVariables` owns case-insensitively. A
 * dependency named `deployer` or `self` must not shadow them: the deploy-time
 * pass would otherwise resolve the token differently than the stored value.
 */
const BUILTIN_FAMILIES = new Set(['deployer', 'self'])

type DeclaredServices = { has(service: string): boolean }

type ParsedToken = {
    token: TemplateToken
    /** The path as written, without braces or padding: `KEY`, `dep.api.url`, … */
    path: string
}

type ScannedTemplate = {
    tokens: ParsedToken[]
    problems: { at: number; message: string }[]
}

/**
 * Classify one path. The reserved forms are checked before the shorthand so
 * `env.KEY` can never silently become a dependency named `env`, and a builtin
 * family can never become a dependency. Everything unrecognised is FOREIGN:
 * only an unclosed token or an empty one is a syntax problem, not a path this
 * module does not own.
 *
 * `declared` is undefined for the lexical view (`templateTokens`), where a
 * two-segment identifier pair is reported as a service candidate. The resolver
 * passes the scope's declared dependencies and downgrades an undeclared pair to
 * foreign.
 */
function classifyToken(input: {
    content: string
    raw: string
    start: number
    end: number
    declared?: DeclaredServices
}): ParsedToken {
    const { content, raw, start, end } = input
    const parts = content.split('.')
    const [head = '', second = '', third = ''] = parts

    const self = (key: string, explicitSecret: boolean): ParsedToken => ({
        path: content,
        token: {
            raw,
            scope: 'self',
            key,
            explicitSecret,
            start,
            end,
        },
    })
    const project = (key: string): ParsedToken => ({
        path: content,
        token: {
            raw,
            scope: 'project',
            key,
            explicitSecret: false,
            start,
            end,
        },
    })
    const service = (name: string, field: string): ParsedToken => ({
        path: content,
        token: {
            raw,
            scope: 'service',
            service: name,
            key: field,
            explicitSecret: false,
            start,
            end,
        },
    })
    const foreign = (): ParsedToken => ({
        path: content,
        token: {
            raw,
            scope: 'foreign',
            key: content,
            explicitSecret: false,
            start,
            end,
        },
    })

    if (parts.length === 1 && NAME_PATTERN.test(head)) {
        return self(head, false)
    }

    if (parts.length === 2 && head === 'env') {
        return self(second, false)
    }
    if (parts.length === 2 && head === 'secrets') {
        return self(second, true)
    }
    if (parts.length === 2 && head === 'project') {
        return project(second)
    }

    if (parts.length === 3 && head === 'dep') {
        return service(second, third)
    }

    if (
        parts.length === 2 &&
        NAME_PATTERN.test(head) &&
        NAME_PATTERN.test(second) &&
        !BUILTIN_FAMILIES.has(head.toLowerCase())
    ) {
        const declared = input.declared
        if (declared === undefined || declared.has(head)) {
            return service(head, second)
        }
    }

    return foreign()
}

/**
 * One pass over a template: every token the grammar accepts, plus the only two
 * syntax problems it has — an unclosed `${` and an empty one. A path this module
 * does not own is a foreign token, not a problem.
 */
function scanTemplate(
    template: string,
    declared?: DeclaredServices
): ScannedTemplate {
    const tokens: ParsedToken[] = []
    const problems: { at: number; message: string }[] = []
    const tokenStarts = new Set<number>()

    for (const match of template.matchAll(TOKEN_PATTERN)) {
        const start = match.index
        const raw = match[0]
        tokenStarts.add(start)
        tokens.push(
            classifyToken({
                content: match[1] ?? '',
                raw,
                start,
                end: start + raw.length,
                declared,
            })
        )
    }

    let open = template.indexOf(OPEN)
    while (open >= 0) {
        if (!tokenStarts.has(open)) {
            const afterOpen = open + (template[open + 2] === '{' ? 3 : 2)
            const close = template.indexOf('}', afterOpen)
            if (close < 0) {
                problems.push({
                    at: open,
                    message: `Unclosed reference at index ${String(open)}: '${OPEN}' has no closing '}'.`,
                })
            } else if (template.slice(afterOpen, close).trim() === '') {
                problems.push({
                    at: open,
                    message: `Empty reference at index ${String(open)}: a reference must name a variable.`,
                })
            }
        }
        open = template.indexOf(OPEN, open + OPEN.length)
    }

    problems.sort((a, b) => a.at - b.at)
    return { tokens, problems }
}

/**
 * Every accepted token in a template, left to right. Never throws.
 *
 * Classification here is lexical: without a scope, a two-segment
 * `<service>.KEY` is reported as `service` because only the caller knows which
 * dependencies are declared. The resolver re-checks `TemplateScope.services`
 * and treats an undeclared pair as foreign.
 */
export function templateTokens(template: string): TemplateToken[] {
    return scanTemplate(template).tokens.map((parsed) => parsed.token)
}

/**
 * What is wrong with the template's SYNTAX (not its resolution): an unclosed
 * `${`, an empty token. Empty array = syntactically fine. An invalid path is not
 * a syntax problem — it is a foreign token owned by the deploy-time resolver.
 */
export function templateProblems(template: string): string[] {
    return scanTemplate(template).problems.map((problem) => problem.message)
}

type SelfLookup =
    | { status: 'found'; value: TemplateScopeValue }
    | { status: 'missing' }
    | { status: 'failed'; error: string }

/**
 * Resolve one template, substituting each OWNED token's value literally and
 * copying every foreign token verbatim. `self` is injected so the recursive
 * entry point can answer a self reference with another dynamic row's resolved
 * value without this function knowing about the row set.
 */
function resolveTemplate(input: {
    key: string
    template: string
    scope: TemplateScope
    self: (key: string) => SelfLookup
}): TemplateResolution {
    const { key, template, scope } = input
    const scanned = scanTemplate(template, scope.services)

    if (scanned.problems.length > 0) {
        return {
            status: 'failed',
            error: `'${key}' has an invalid template: ${scanned.problems
                .map((problem) => problem.message)
                .join(' ')}`,
            references: [],
        }
    }

    const references: DynamicVariableReference[] = []
    const seen = new Set<string>()
    const reference = (entry: DynamicVariableReference): void => {
        // The column is a dependency list, so two spellings of the same value
        // (`KEY` and `env.KEY`) are one entry; first appearance keeps the path.
        const identity = `${entry.type}\u0000${entry.id}\u0000${entry.property}`
        if (seen.has(identity)) return
        seen.add(identity)
        references.push(entry)
    }

    let value = ''
    let cursor = 0
    let secret = false

    const fail = (detail: string): TemplateResolution => ({
        status: 'failed',
        error: `'${key}' ${detail}`,
        references: [...references],
    })

    for (const { token, path } of scanned.tokens) {
        value += template.slice(cursor, token.start)
        cursor = token.end

        // Not ours: the deploy-time builtin pass resolves it on the assembled
        // environment, so the token must survive byte-for-byte.
        if (token.scope === 'foreign') {
            value += token.raw
            continue
        }

        if (token.scope === 'self') {
            const lookup = input.self(token.key)
            if (lookup.status === 'missing') {
                return fail(
                    `references '${token.raw}', which is not set in this environment.`
                )
            }
            if (lookup.status === 'failed') {
                return fail(
                    `references '${token.raw}', which cannot be resolved: ${lookup.error}`
                )
            }
            value += lookup.value.value
            if (lookup.value.isSecret || token.explicitSecret) secret = true
            reference({
                type: 'environment',
                id: lookup.value.id ?? scope.environmentId ?? 'environment',
                property: token.key,
                path,
            })
            continue
        }

        if (token.scope === 'project') {
            const found = scope.project.get(token.key)
            if (!found) {
                return fail(
                    `references '${token.raw}', which is not set in the project defaults.`
                )
            }
            value += found.value
            if (found.isSecret || token.explicitSecret) secret = true
            reference({
                type: 'project',
                id: scope.projectId ?? 'project',
                property: token.key,
                path,
            })
            continue
        }

        const service = token.service ?? ''
        const dependency =
            service === '' ? undefined : scope.services.get(service)
        if (!dependency) {
            return fail(
                `references '${token.raw}', but '${service}' is not a dependency of this service.`
            )
        }
        const found = dependency.get(token.key)
        if (!found) {
            return fail(
                `references '${token.raw}', but '${service}' does not expose '${token.key}'.`
            )
        }
        value += found.value
        if (found.isSecret || token.explicitSecret) secret = true
        reference({
            type: 'service',
            id: scope.serviceIds?.get(service) ?? service,
            property: token.key,
            path,
        })
    }

    // Everything after the last token is literal too; a template with no owned
    // tokens resolves to itself, `secret: false`.
    value += template.slice(cursor)

    return { status: 'resolved', value, secret, references }
}

/** Resolve ONE template (no recursion into other dynamic rows). */
export function resolveVariableTemplate(input: {
    key: string
    template: string
    scope: TemplateScope
}): TemplateResolution {
    return resolveTemplate({
        key: input.key,
        template: input.template,
        scope: input.scope,
        self: (key) => {
            const found = input.scope.self.get(key)
            return found === undefined
                ? { status: 'missing' }
                : { status: 'found', value: found }
        },
    })
}

/**
 * Resolve a set of DYNAMIC rows together. A self reference naming another row in
 * the set resolves that row first, so `${A}` sees A's substituted value, not a
 * stale stored one. DFS with cycle detection: the stack from a repeated key is
 * the cycle, and every row on it is failed with the same message and cached, so
 * no row is retried forever.
 *
 * A `self` key that is NOT in the set is an already-resolved scope value (an
 * environment row, a shared group, the service's own value) and falls back to
 * `scope.self`.
 */
export function resolveVariableTemplates(
    rows: readonly { key: string; template: string }[],
    scope: TemplateScope
): Map<string, TemplateResolution> {
    const templates = new Map<string, string>()
    for (const row of rows) templates.set(row.key, row.template)

    const settled = new Map<string, TemplateResolution>()
    const resolving: string[] = []

    const resolveRow = (key: string, template: string): TemplateResolution => {
        const done = settled.get(key)
        if (done) return done

        const cycleAt = resolving.indexOf(key)
        if (cycleAt >= 0) {
            const cycle = [...resolving.slice(cycleAt), key]
            const failed: TemplateResolution = {
                status: 'failed',
                error: `Environment variable cycle: ${cycle.join(' → ')}`,
                references: [],
            }
            // Every member is on the cycle path; failing all of them here means
            // unwinding frames cannot retry or overwrite the verdict.
            for (const member of resolving.slice(cycleAt)) {
                settled.set(member, failed)
            }
            return failed
        }

        const lookupSelf = (selfKey: string): SelfLookup => {
            const referenced = templates.get(selfKey)
            if (referenced === undefined) {
                const found = scope.self.get(selfKey)
                return found === undefined
                    ? { status: 'missing' }
                    : { status: 'found', value: found }
            }

            const resolved = resolveRow(selfKey, referenced)
            if (resolved.status === 'failed') {
                return { status: 'failed', error: resolved.error }
            }
            // No row id is part of this API, so the reference falls back to the
            // environment id; the value itself is the recursively resolved one.
            return {
                status: 'found',
                value: { value: resolved.value, isSecret: resolved.secret },
            }
        }

        resolving.push(key)
        const result = resolveTemplate({
            key,
            template,
            scope,
            self: lookupSelf,
        })
        resolving.pop()

        // A deeper lookup may have settled this row as part of a cycle while the
        // frame was on the stack; that verdict wins over the derived failure.
        const settledByCycle = settled.get(key)
        if (settledByCycle) return settledByCycle

        settled.set(key, result)
        return result
    }

    const results = new Map<string, TemplateResolution>()
    for (const row of rows) {
        results.set(row.key, resolveRow(row.key, row.template))
    }
    return results
}
