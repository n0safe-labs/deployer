import {
    findUnresolvedInterpolation,
    IMPORT_VALUE_PLACEHOLDER,
    isVariableKey,
    looksLikeSecretKey,
    unescapeComposeDollars,
} from './util'

import type { ConfigEnvironmentVariable } from '../schema'
import type { ImportContext } from './warnings'

type VariableInput = {
    readonly key: string
    /** `null`/`undefined` means the value comes from the environment. */
    readonly rawValue: unknown
    readonly secret: boolean
    readonly service: string
    readonly path: string
    readonly codePrefix: string
    /** Compose interpolates `${VAR}` at `docker compose up` time; other sources do not. */
    readonly composeInterpolation?: boolean
}

/**
 * Convert one source variable to a `deployer.yaml` variable.
 *
 * Secrets and unresolved values never reach the generated file: the literal is
 * replaced with {@link IMPORT_VALUE_PLACEHOLDER} and a needs-value entry names
 * the source path. Returning `null` means the entry was rejected (bad key,
 * wrong type, too long) and a warning explains why.
 */
export function importVariable(
    ctx: ImportContext,
    input: VariableInput
): ConfigEnvironmentVariable | null {
    const { key, path, service, codePrefix } = input
    if (!isVariableKey(key)) {
        ctx.warn(
            `${codePrefix}/env-key`,
            path,
            `"${key}" is not a valid environment variable name; the entry was skipped`
        )
        return null
    }

    let secret = input.secret
    if (!secret && looksLikeSecretKey(key)) {
        secret = true
        ctx.warn(
            `${codePrefix}/env-secret-key`,
            path,
            `"${key}" looks like a credential by name; its value was not imported and the variable is marked secret; TODO: provide the value in the platform`
        )
    }

    const raw = input.rawValue
    if (raw === null || raw === undefined) {
        ctx.needValue({
            service,
            key,
            path,
            secret,
            reason: 'the source has no value (it is read from the environment at runtime)',
        })
        return { key, value: IMPORT_VALUE_PLACEHOLDER, secret }
    }

    if (
        typeof raw !== 'string' &&
        typeof raw !== 'number' &&
        typeof raw !== 'boolean'
    ) {
        ctx.warn(
            `${codePrefix}/env-type`,
            path,
            `the value is a ${Array.isArray(raw) ? 'list' : 'mapping'} and cannot be imported; TODO: provide "${key}" as a plain value`
        )
        return null
    }

    if (secret) {
        ctx.needValue({
            service,
            key,
            path,
            secret: true,
            reason: 'the value is a credential or is marked secret; TODO: provide it through the platform secret store',
        })
        return { key, value: IMPORT_VALUE_PLACEHOLDER, secret: true }
    }

    const text = typeof raw === 'string' ? raw : String(raw)
    const value = input.composeInterpolation
        ? unescapeComposeDollars(text)
        : text
    const unresolved = input.composeInterpolation
        ? findUnresolvedInterpolation(text)
        : []
    if (unresolved.length > 0) {
        ctx.needValue({
            service,
            key,
            path,
            secret: false,
            reason: `compose would interpolate ${unresolved.join(', ')}; TODO: supply the resolved value`,
        })
        return { key, value: IMPORT_VALUE_PLACEHOLDER, secret: false }
    }
    if (value.length > 65_536) {
        ctx.warn(
            `${codePrefix}/env-too-long`,
            path,
            `the value is longer than 65536 characters; the variable was skipped`
        )
        return null
    }
    return { key, value, secret: false }
}

/** Append while keeping the source's first-seen order and reporting duplicates. */
export function appendVariable(
    ctx: ImportContext,
    variables: ConfigEnvironmentVariable[],
    byKey: Map<string, number>,
    variable: ConfigEnvironmentVariable,
    path: string,
    codePrefix: string
): void {
    const existing = byKey.get(variable.key)
    if (existing === undefined) {
        byKey.set(variable.key, variables.length)
        variables.push(variable)
        return
    }
    ctx.warn(
        `${codePrefix}/env-duplicate`,
        path,
        `duplicate environment variable "${variable.key}"; the last value wins`
    )
    variables[existing] = variable
}

/**
 * Parse dotenv-like text (`KEY=value` per line). Dokploy stores application
 * variables in this shape. Lines without `=` are reported as needing a value.
 */
export function parseDotenv(
    ctx: ImportContext,
    source: string,
    service: string,
    path: string,
    codePrefix: string
): ConfigEnvironmentVariable[] {
    const variables: ConfigEnvironmentVariable[] = []
    const byKey = new Map<string, number>()
    for (const [index, line] of source.split(/\r?\n/).entries()) {
        const trimmed = line.trim()
        if (trimmed === '' || trimmed.startsWith('#')) continue
        const equals = trimmed.indexOf('=')
        const key = (equals === -1 ? trimmed : trimmed.slice(0, equals)).trim()
        const rawValue = equals === -1 ? null : trimmed.slice(equals + 1)
        const variable = importVariable(ctx, {
            key,
            rawValue,
            secret: false,
            service,
            path: `${path}[${String(index)}]`,
            codePrefix,
        })
        if (variable !== null) {
            appendVariable(
                ctx,
                variables,
                byKey,
                variable,
                `${path}[${String(index)}]`,
                codePrefix
            )
        }
    }
    return variables
}
