import { createStore, nextId } from '@/mocks/store'
import { hexId } from '@/mocks/random'

export type VariableScope = 'runtime' | 'build' | 'both'

export interface ServiceVariable {
    id: string
    serviceId: string
    environmentId: string
    key: string
    value: string
    secret: boolean
    scope: VariableScope
    updatedAt: string
}

export interface VariableDraft {
    key: string
    value: string
    secret: boolean
    scope: VariableScope
}

export const SCOPE_LABEL: Record<VariableScope, string> = {
    runtime: 'Runtime',
    build: 'Build',
    both: 'Build and runtime',
}

const SECRET_KEY = /(PASSWORD|PASSWD|TOKEN|SECRET|KEY|CREDENTIAL|PRIVATE)/i

/** Keys that look sensitive default to secret. */
export function looksSecret(key: string): boolean {
    return SECRET_KEY.test(key)
}

const KEY_FORMAT = /^[A-Za-z_][A-Za-z0-9_]*$/
export function isValidKey(key: string): boolean {
    return KEY_FORMAT.test(key)
}

/** Seeds are generated lazily per (service, environment) the first time it is read. */
const seeded = new Set<string>()

function seedFor(serviceId: string, environmentId: string): ServiceVariable[] {
    const now = Date.now()
    const day = 86_400_000
    const rows: [string, string, boolean, VariableScope, number][] = [
        ['NODE_ENV', 'production', false, 'both', 12],
        ['PORT', '3000', false, 'runtime', 30],
        ['LOG_LEVEL', 'info', false, 'runtime', 3],
        ['DATABASE_URL', `postgres://app:${hexId(serviceId + environmentId, 10)}@db.internal:5432/app`, true, 'runtime', 5],
        ['SESSION_SECRET', hexId(`${serviceId}${environmentId}s`, 32), true, 'runtime', 21],
        ['STRIPE_API_KEY', `sk_live_${hexId(`${serviceId}${environmentId}k`, 24)}`, true, 'runtime', 40],
        ['NEXT_PUBLIC_API_URL', 'https://api.example.com', false, 'build', 8],
    ]
    return rows.map(([key, value, secret, scope, age]) => ({
        id: nextId('var'),
        serviceId,
        environmentId,
        key,
        value,
        secret,
        scope,
        updatedAt: new Date(now - age * day).toISOString(),
    }))
}

export const variablesStore = createStore<ServiceVariable[]>(() => [])

/** Make sure the seed exists before the first read of a (service, environment). */
export function ensureSeed(serviceId: string, environmentId: string): void {
    const tag = `${serviceId}:${environmentId}`
    if (seeded.has(tag)) return
    seeded.add(tag)
    variablesStore.update((all) => [...all, ...seedFor(serviceId, environmentId)])
}

/** Services whose variables changed since the last restart. */
export const pendingRestartStore = createStore<ReadonlySet<string>>(() => new Set())

function flagRestart(serviceId: string): void {
    pendingRestartStore.update((current) => new Set(current).add(serviceId))
}

export function saveVariable(
    serviceId: string,
    environmentId: string,
    draft: VariableDraft & { id?: string }
): ServiceVariable {
    ensureSeed(serviceId, environmentId)
    const updatedAt = new Date().toISOString()
    let saved: ServiceVariable
    if (draft.id) {
        saved = {
            id: draft.id,
            serviceId,
            environmentId,
            key: draft.key,
            value: draft.value,
            secret: draft.secret,
            scope: draft.scope,
            updatedAt,
        }
        variablesStore.update((all) => all.map((v) => (v.id === draft.id ? saved : v)))
    } else {
        saved = { ...draft, id: nextId('var'), serviceId, environmentId, updatedAt }
        variablesStore.update((all) => [...all, saved])
    }
    flagRestart(serviceId)
    return saved
}

export function deleteVariable(serviceId: string, id: string): void {
    variablesStore.update((all) => all.filter((v) => v.id !== id))
    flagRestart(serviceId)
}

// ── .env import ──────────────────────────────────────────────────────────────

export interface EnvImportItem extends VariableDraft {
    /** True when the key already exists in this environment (the import overwrites it). */
    exists: boolean
}

export interface EnvParseResult {
    items: Omit<EnvImportItem, 'exists'>[]
    invalid: { line: number; text: string; reason: string }[]
    duplicates: string[]
}

/** KEY=VALUE per line; `#` comments, `export ` prefix and surrounding quotes are understood. */
export function parseEnv(text: string): EnvParseResult {
    const byKey = new Map<string, Omit<EnvImportItem, 'exists'>>()
    const invalid: EnvParseResult['invalid'] = []
    const duplicates = new Set<string>()
    text.replace(/\r\n/g, '\n')
        .split('\n')
        .forEach((raw, index) => {
            const line = raw.trim()
            if (line === '' || line.startsWith('#')) return
            const body = line.replace(/^export\s+/, '')
            const eq = body.indexOf('=')
            if (eq <= 0) {
                invalid.push({ line: index + 1, text: line, reason: 'Missing "=" between key and value' })
                return
            }
            const key = body.slice(0, eq).trim()
            let value = body.slice(eq + 1).trim()
            if (!isValidKey(key)) {
                invalid.push({ line: index + 1, text: line, reason: `"${key}" is not a valid key` })
                return
            }
            if (
                value.length >= 2 &&
                ((value.startsWith('"') && value.endsWith('"')) ||
                    (value.startsWith("'") && value.endsWith("'")))
            ) {
                value = value.slice(1, -1)
            }
            if (byKey.has(key)) duplicates.add(key)
            byKey.set(key, { key, value, secret: looksSecret(key), scope: 'runtime' })
        })
    return { items: [...byKey.values()], invalid, duplicates: [...duplicates] }
}

export function applyEnvImport(
    serviceId: string,
    environmentId: string,
    items: readonly EnvImportItem[]
): { added: number; updated: number } {
    ensureSeed(serviceId, environmentId)
    const updatedAt = new Date().toISOString()
    let added = 0
    let updated = 0
    variablesStore.update((all) => {
        let next = [...all]
        for (const item of items) {
            const index = next.findIndex(
                (v) => v.serviceId === serviceId && v.environmentId === environmentId && v.key === item.key
            )
            if (index >= 0) {
                const current = next[index]
                if (current) {
                    next[index] = { ...current, value: item.value, secret: item.secret, updatedAt }
                    updated += 1
                }
            } else {
                next = [
                    ...next,
                    {
                        id: nextId('var'),
                        serviceId,
                        environmentId,
                        key: item.key,
                        value: item.value,
                        secret: item.secret,
                        scope: item.scope,
                        updatedAt,
                    },
                ]
                added += 1
            }
        }
        return next
    })
    if (added + updated > 0) flagRestart(serviceId)
    return { added, updated }
}
