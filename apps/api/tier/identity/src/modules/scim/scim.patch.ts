import { ScimInvalid } from './scim.errors'
import { type ScimFilterNode, parseScimFilterAst } from './scim.filter'

export const SCIM_PATCH_SCHEMA = 'urn:ietf:params:scim:api:messages:2.0:PatchOp'

export const SCIM_ROLE_EXTENSION =
    'urn:deployer:params:scim:schemas:extension:role'

export type ScimPatchOperationKind = 'add' | 'replace' | 'remove'

export type ScimPatchOperation = {
    readonly op: ScimPatchOperationKind
    readonly path?: string | undefined
    readonly value?: unknown
}

export type ScimUserPatch = {
    readonly active?: boolean
    readonly name?: string
    readonly userName?: string
    readonly externalId?: string | null
}

export type ScimUserPatchState = {
    readonly active: boolean
    readonly userName: string
    readonly externalId: string | null
    readonly name: string
    readonly email: string | null
}

export type ScimUserPatchResult = {
    readonly active: boolean
    readonly userName: string
    readonly externalId: string | null
    readonly name: string
    readonly email: string | null
    readonly changed: readonly string[]
}

function invalid(
    reason: string,
    scimType:
        | 'invalidSyntax'
        | 'invalidPath'
        | 'noTarget'
        | 'invalidValue'
        | 'invalidFilter' = 'invalidSyntax'
): ScimInvalid {
    return new ScimInvalid({ reason, scimType })
}

/** Validate the PATCH envelope and every operation's shape. */
export function validatePatchRequest(
    body: Record<string, unknown>
): ScimPatchOperation[] {
    if (body.schemas !== undefined) {
        const schemas = body.schemas
        if (
            !Array.isArray(schemas) ||
            !schemas.every((entry) => typeof entry === 'string') ||
            !schemas.includes(SCIM_PATCH_SCHEMA)
        ) {
            throw invalid(
                `a SCIM PATCH request must declare the ${SCIM_PATCH_SCHEMA} schema`
            )
        }
    }
    const operations = body.Operations
    if (!Array.isArray(operations) || operations.length === 0) {
        throw invalid('a SCIM PATCH needs a non-empty Operations array')
    }
    return operations.map((raw) => {
        if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
            throw invalid('a SCIM PATCH operation must be an object')
        }
        const operation = raw as Record<string, unknown>
        if (typeof operation.op !== 'string') {
            throw invalid('a SCIM PATCH operation needs an op')
        }
        const op = operation.op.trim().toLowerCase()
        if (op !== 'add' && op !== 'replace' && op !== 'remove') {
            throw invalid(`"${operation.op}" is not a SCIM PATCH operation`)
        }
        let path: string | undefined
        if (operation.path !== undefined) {
            if (
                typeof operation.path !== 'string' ||
                operation.path.trim() === ''
            ) {
                throw invalid(
                    'a SCIM PATCH path must be a non-empty string',
                    'invalidPath'
                )
            }
            path = operation.path.trim()
        }
        if (op === 'remove' && path === undefined) {
            throw invalid(
                'a SCIM PATCH remove operation requires a path',
                'invalidPath'
            )
        }
        if (op !== 'remove' && operation.value === undefined) {
            throw invalid('a SCIM PATCH add/replace requires a value')
        }
        if (path === undefined) {
            const value = operation.value
            if (
                op !== 'remove' &&
                (typeof value !== 'object' ||
                    value === null ||
                    Array.isArray(value))
            ) {
                throw invalid(
                    'a pathless SCIM PATCH operation requires an object value'
                )
            }
        }
        return {
            op,
            ...(path === undefined ? {} : { path }),
            ...(operation.value === undefined
                ? {}
                : { value: operation.value }),
        }
    })
}

function extractEmail(value: unknown): string | undefined {
    if (typeof value === 'string') {
        const trimmed = value.trim()
        return trimmed === '' ? undefined : trimmed.toLowerCase()
    }
    if (Array.isArray(value)) {
        for (const entry of value) {
            const email = extractEmail(entry)
            if (email !== undefined) return email
        }
        return undefined
    }
    if (typeof value === 'object' && value !== null) {
        const record = value as Record<string, unknown>
        if ('value' in record) return extractEmail(record.value)
    }
    return undefined
}

type InternalUserState = {
    active: boolean
    userName: string
    externalId: string | null
    email: string | null
    name: string
    formatted: string | null
    givenName: string
    familyName: string
}

function initialState(state: ScimUserPatchState): InternalUserState {
    const parts = state.name.trim().split(/\s+/).filter(Boolean)
    return {
        active: state.active,
        userName: state.userName,
        externalId: state.externalId,
        email: state.email,
        name: state.name,
        formatted: null,
        givenName: parts[0] ?? '',
        familyName: parts.slice(1).join(' '),
    }
}

function currentName(state: InternalUserState): string {
    if (state.formatted !== null && state.formatted.trim() !== '') {
        return state.formatted.trim()
    }
    const combined = [state.givenName, state.familyName]
        .filter((part) => part.trim() !== '')
        .join(' ')
        .trim()
    if (combined !== '') return combined
    return state.name !== '' ? state.name : state.userName
}

function applyNameObject(
    state: InternalUserState,
    value: unknown,
    op: ScimPatchOperationKind,
    touch: (key: string) => void
): void {
    if (op === 'remove') {
        state.formatted = null
        state.givenName = ''
        state.familyName = ''
        touch('name')
        return
    }
    if (typeof value === 'string') {
        const trimmed = value.trim()
        if (trimmed === '') {
            throw invalid('a SCIM user name cannot be empty', 'invalidValue')
        }
        state.formatted = trimmed
        touch('name')
        return
    }
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw invalid('a SCIM user name must be an object', 'invalidValue')
    }
    const record = value as Record<string, unknown>
    for (const [key, entry] of Object.entries(record)) {
        const lower = key.toLowerCase()
        if (lower === 'formatted') {
            if (entry === null) {
                state.formatted = null
            } else if (typeof entry === 'string' && entry.trim() !== '') {
                state.formatted = entry.trim()
            } else {
                throw invalid('name.formatted must be a string', 'invalidValue')
            }
            touch('name')
        } else if (lower === 'givenname') {
            if (entry === null) {
                state.givenName = ''
            } else if (typeof entry === 'string') {
                state.givenName = entry.trim()
            } else {
                throw invalid('name.givenName must be a string', 'invalidValue')
            }
            touch('name')
        } else if (lower === 'familyname') {
            if (entry === null) {
                state.familyName = ''
            } else if (typeof entry === 'string') {
                state.familyName = entry.trim()
            } else {
                throw invalid(
                    'name.familyName must be a string',
                    'invalidValue'
                )
            }
            touch('name')
        } else {
            throw invalid(
                `SCIM user name attribute "${key}" is not supported`,
                'invalidPath'
            )
        }
    }
}

function applyUserPath(
    state: InternalUserState,
    op: ScimPatchOperationKind,
    path: string,
    value: unknown,
    touch: (key: string) => void
): void {
    const lower = path.toLowerCase()
    switch (lower) {
        case 'active':
            if (op === 'remove') {
                throw invalid('active cannot be removed', 'invalidPath')
            }
            if (typeof value !== 'boolean') {
                throw invalid('active must be a boolean', 'invalidValue')
            }
            state.active = value
            touch('active')
            return
        case 'username':
            if (op === 'remove') {
                throw invalid('userName cannot be removed', 'invalidPath')
            }
            if (typeof value !== 'string' || value.trim() === '') {
                throw invalid(
                    'userName must be a non-empty string',
                    'invalidValue'
                )
            }
            state.userName = value.trim().toLowerCase()
            touch('userName')
            return
        case 'externalid':
            if (op === 'remove' || value === null) {
                state.externalId = null
            } else if (typeof value === 'string') {
                state.externalId = value.trim() === '' ? null : value
            } else {
                throw invalid('externalId must be a string', 'invalidValue')
            }
            touch('externalId')
            return
        case 'name':
            applyNameObject(state, value, op, touch)
            return
        case 'name.formatted':
        case 'displayname':
            if (op === 'remove') {
                state.formatted = null
            } else if (typeof value === 'string' && value.trim() !== '') {
                state.formatted = value.trim()
            } else {
                throw invalid(
                    `${path} must be a non-empty string`,
                    'invalidValue'
                )
            }
            touch('name')
            return
        case 'name.givenname':
            if (op === 'remove') {
                state.givenName = ''
            } else if (typeof value === 'string') {
                state.givenName = value.trim()
            } else {
                throw invalid('name.givenName must be a string', 'invalidValue')
            }
            touch('name')
            return
        case 'name.familyname':
            if (op === 'remove') {
                state.familyName = ''
            } else if (typeof value === 'string') {
                state.familyName = value.trim()
            } else {
                throw invalid(
                    'name.familyName must be a string',
                    'invalidValue'
                )
            }
            touch('name')
            return
        case 'emails':
            if (op === 'remove') {
                throw invalid(
                    'the primary email cannot be removed',
                    'invalidPath'
                )
            }
            if (Array.isArray(value)) {
                const email = extractEmail(value)
                if (email === undefined) {
                    throw invalid(
                        'emails needs at least one value',
                        'invalidValue'
                    )
                }
                state.email = email
            } else {
                const email = extractEmail(value)
                if (email === undefined) {
                    throw invalid(
                        'emails must be a string or value object',
                        'invalidValue'
                    )
                }
                state.email = email
            }
            touch('emails')
            return
        case 'emails.value':
            if (op === 'remove') {
                throw invalid(
                    'the primary email cannot be removed',
                    'invalidPath'
                )
            }
            if (typeof value !== 'string' || value.trim() === '') {
                throw invalid(
                    'emails.value must be a non-empty string',
                    'invalidValue'
                )
            }
            state.email = value.trim().toLowerCase()
            touch('emails')
            return
        default:
            if (/^emails\[\]\.value$/i.test(path)) {
                throw invalid(
                    'emails value filter path is malformed',
                    'invalidPath'
                )
            }
            if (/^emails\[[^\]]+\]\.value$/i.test(path)) {
                if (op === 'remove') {
                    throw invalid(
                        'the primary email cannot be removed',
                        'invalidPath'
                    )
                }
                if (typeof value !== 'string' || value.trim() === '') {
                    throw invalid(
                        'emails.value must be a non-empty string',
                        'invalidValue'
                    )
                }
                state.email = value.trim().toLowerCase()
                touch('emails')
                return
            }
            if (/^emails\[[^\]]+\]$/i.test(path)) {
                if (op === 'remove') {
                    throw invalid(
                        'the primary email cannot be removed',
                        'invalidPath'
                    )
                }
                const email = extractEmail(value)
                if (email === undefined) {
                    throw invalid(
                        'emails must be a string or value object',
                        'invalidValue'
                    )
                }
                state.email = email
                touch('emails')
                return
            }
            throw invalid(
                `SCIM User PATCH path "${path}" is not supported`,
                'invalidPath'
            )
    }
}

/**
 * Apply a validated SCIM User PATCH to the current state and return the final
 * resource fields plus the touched field keys. Pure; repository writes happen
 * in the service.
 */
export function applyUserPatch(
    current: ScimUserPatchState,
    body: Record<string, unknown>
): ScimUserPatchResult {
    const operations = validatePatchRequest(body)
    const state = initialState(current)
    const touched: string[] = []
    const touch = (key: string): void => {
        if (!touched.includes(key)) touched.push(key)
    }
    for (const operation of operations) {
        if (operation.path === undefined) {
            if (operation.op === 'remove') {
                throw invalid(
                    'a pathless remove is not supported',
                    'invalidPath'
                )
            }
            const record = operation.value as Record<string, unknown>
            for (const [key, value] of Object.entries(record)) {
                if (['schemas', 'id', 'meta'].includes(key.toLowerCase())) {
                    continue
                }
                applyUserPath(state, operation.op, key, value, touch)
            }
            continue
        }
        applyUserPath(
            state,
            operation.op,
            operation.path,
            operation.value,
            touch
        )
    }
    return {
        active: state.active,
        userName: state.userName,
        externalId: state.externalId,
        name: currentName(state),
        email: state.email,
        changed: touched,
    }
}

/**
 * Legacy shape helper kept for callers/tests that only need the fields the
 * identity rows own from a User PATCH.
 */
export function parseScimUserPatch(
    body: Record<string, unknown>
): ScimUserPatch {
    const result = applyUserPatch(
        {
            active: true,
            userName: '',
            externalId: null,
            name: '',
            email: null,
        },
        body
    )
    const patch: {
        active?: boolean
        name?: string
        userName?: string
        externalId?: string | null
    } = {}
    if (result.changed.includes('active')) patch.active = result.active
    if (result.changed.includes('name')) patch.name = result.name
    if (result.changed.includes('userName')) patch.userName = result.userName
    if (result.changed.includes('externalId')) {
        patch.externalId = result.externalId
    }
    return patch
}

export type GroupPatchPath =
    | { readonly kind: 'displayName' }
    | { readonly kind: 'externalId' }
    | { readonly kind: 'role' }
    | { readonly kind: 'members' }
    | { readonly kind: 'memberIndex'; readonly index: number }
    | { readonly kind: 'memberFilter'; readonly filter: ScimFilterNode }

/** Parse a SCIM Group PATCH path or throw `invalidPath`. */
export function parseGroupPatchPath(path: string): GroupPatchPath {
    const lower = path.trim().toLowerCase()
    if (lower === 'displayname') return { kind: 'displayName' }
    if (lower === 'externalid') return { kind: 'externalId' }
    if (
        lower === SCIM_ROLE_EXTENSION.toLowerCase() ||
        lower === `${SCIM_ROLE_EXTENSION.toLowerCase()}.role` ||
        lower === 'role'
    ) {
        return { kind: 'role' }
    }
    if (lower === 'members') return { kind: 'members' }
    const indexMatch = /^members\[(\d+)\]$/.exec(lower)
    if (indexMatch !== null) {
        return { kind: 'memberIndex', index: Number(indexMatch[1]) }
    }
    const filterMatch = /^members\[(.+)\]$/.exec(lower)
    if (filterMatch !== null) {
        try {
            const filter = parseScimFilterAst(filterMatch[1], {
                attributes: ['value', 'id', 'display', 'type'],
            })
            if (filter === undefined) {
                throw invalid('members filter path is empty', 'invalidPath')
            }
            return { kind: 'memberFilter', filter }
        } catch (cause) {
            if (cause instanceof ScimInvalid) {
                throw invalid(
                    `SCIM Group PATCH path "${path}" has an invalid member filter`,
                    'invalidPath'
                )
            }
            throw cause
        }
    }
    throw invalid(
        `SCIM Group PATCH path "${path}" is not supported`,
        'invalidPath'
    )
}

/** Read the role value carried by the custom role extension (or a bare string). */
export function groupPatchRoleValue(
    value: unknown,
    op: ScimPatchOperationKind
): string | null {
    if (op === 'remove' || value === null || value === undefined) return null
    if (typeof value === 'string') {
        const trimmed = value.trim()
        return trimmed === '' ? null : trimmed
    }
    if (typeof value === 'object' && !Array.isArray(value)) {
        const record = value as Record<string, unknown>
        if (record.role === undefined || record.role === null) return null
        if (typeof record.role !== 'string') {
            throw invalid(
                'role extension value must be a string',
                'invalidValue'
            )
        }
        const trimmed = record.role.trim()
        return trimmed === '' ? null : trimmed
    }
    throw invalid(
        'role extension value must be a string or { role } object',
        'invalidValue'
    )
}

/** Extract SCIM member ids (`{ value }` objects or strings) from a PATCH value. */
export function memberIdsFromPatchValue(
    value: unknown,
    allowEmpty: boolean
): string[] {
    if (value === undefined) {
        if (allowEmpty) return []
        throw invalid('members requires a value', 'invalidValue')
    }
    const ids: string[] = []
    const collect = (entry: unknown): void => {
        if (typeof entry === 'string') {
            if (entry.trim() !== '') ids.push(entry.trim())
            return
        }
        if (typeof entry === 'object' && entry !== null) {
            const record = entry as Record<string, unknown>
            if (
                typeof record.value === 'string' &&
                record.value.trim() !== ''
            ) {
                ids.push(record.value.trim())
                return
            }
            throw invalid('a SCIM member needs a string value', 'invalidValue')
        }
        throw invalid(
            'a SCIM member must be an object or string',
            'invalidValue'
        )
    }
    if (Array.isArray(value)) {
        for (const entry of value) collect(entry)
    } else {
        collect(value)
    }
    if (!allowEmpty && ids.length === 0) {
        throw invalid('members requires at least one member', 'invalidValue')
    }
    return ids
}
