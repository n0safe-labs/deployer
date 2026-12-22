import type {
    OrganizationCapabilities,
    OrganizationServiceAccount,
    OrganizationServiceAccountCreateBody,
    OrganizationServiceAccountMintTokenBody,
    OrganizationServiceAccountRotateTokenBody,
    OrganizationServiceAccountToken,
} from '@deployer/bff-contracts/modules/organizations'

import { SERVICE_ACCOUNTS_COPY } from './service-accounts-copy'

/**
 * Pure view-model, validation and payload helpers for the service-accounts panel.
 * No React, so every state/expiry/payload rule has a Node spec.
 */

export type ServiceAccountState = 'active' | 'revoked' | 'expired'
export type ServiceAccountTokenState = ServiceAccountState

const DAY_MS = 24 * 60 * 60 * 1000

function asDate(value: string | null | undefined): Date | null {
    if (value === null || value === undefined || value === '') return null
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? null : date
}

export function serviceAccountState(
    account: Pick<
        OrganizationServiceAccount,
        'status' | 'revokedAt' | 'expiresAt'
    >,
    now: Date = new Date()
): ServiceAccountState {
    if (account.status === 'revoked' || account.revokedAt !== null) {
        return 'revoked'
    }
    const expiresAt = asDate(account.expiresAt)
    if (expiresAt !== null && expiresAt.getTime() <= now.getTime()) {
        return 'expired'
    }
    return 'active'
}

export function serviceAccountStateLabel(
    account: Pick<
        OrganizationServiceAccount,
        'status' | 'revokedAt' | 'expiresAt'
    >,
    now: Date = new Date()
): string {
    return SERVICE_ACCOUNTS_COPY.stateLabels[serviceAccountState(account, now)]
}

export function serviceAccountTokenState(
    token: Pick<OrganizationServiceAccountToken, 'revokedAt' | 'expiresAt'>,
    now: Date = new Date()
): ServiceAccountTokenState {
    if (token.revokedAt !== null) return 'revoked'
    const expiresAt = asDate(token.expiresAt)
    if (expiresAt !== null && expiresAt.getTime() <= now.getTime()) {
        return 'expired'
    }
    return 'active'
}

export function serviceAccountTokenStateLabel(
    token: Pick<OrganizationServiceAccountToken, 'revokedAt' | 'expiresAt'>,
    now: Date = new Date()
): string {
    return SERVICE_ACCOUNTS_COPY.stateLabels[
        serviceAccountTokenState(token, now)
    ]
}

/** Human expiry wording relative to `now`: never, expired N days ago, or expires in N days. */
export function serviceAccountExpiryLabel(
    expiresAt: string | null,
    now: Date = new Date()
): string {
    if (expiresAt === null || expiresAt === '') {
        return SERVICE_ACCOUNTS_COPY.expiry.never
    }
    const date = asDate(expiresAt)
    if (date === null) return SERVICE_ACCOUNTS_COPY.expiry.unknown
    const diff = date.getTime() - now.getTime()
    if (diff <= 0) {
        if (diff > -DAY_MS) return SERVICE_ACCOUNTS_COPY.expiry.expired
        return SERVICE_ACCOUNTS_COPY.expiry.agoDays(
            Math.ceil(Math.abs(diff) / DAY_MS)
        )
    }
    return SERVICE_ACCOUNTS_COPY.expiry.inDays(Math.ceil(diff / DAY_MS))
}

export function canManageServiceAccounts(
    capabilities: Pick<OrganizationCapabilities, 'canManage'> | null | undefined
): boolean {
    return capabilities?.canManage === true
}

export const SERVICE_ACCOUNT_ROLE_VALUES = [
    'viewer',
    'operator',
    'admin',
    'user',
] as const

export type ServiceAccountRole = (typeof SERVICE_ACCOUNT_ROLE_VALUES)[number]

export interface ServiceAccountRoleOption {
    readonly value: ServiceAccountRole
    readonly label: string
    readonly description: string
}

export const SERVICE_ACCOUNT_ROLE_OPTIONS: readonly ServiceAccountRoleOption[] =
    SERVICE_ACCOUNT_ROLE_VALUES.map((value) => ({
        value,
        label: SERVICE_ACCOUNTS_COPY.roleLabels[value] ?? value,
        description: SERVICE_ACCOUNTS_COPY.roleDescriptions[value] ?? '',
    }))

export function isServiceAccountRole(
    value: string
): value is ServiceAccountRole {
    return (SERVICE_ACCOUNT_ROLE_VALUES as readonly string[]).includes(value)
}

export function serviceAccountRoleLabel(role: string): string {
    return (
        SERVICE_ACCOUNTS_COPY.roleLabels[role] ??
        role.replace(/[-_]/g, ' ').replace(/^./, (c) => c.toUpperCase())
    )
}

// ── Create form ─────────────────────────────────────────────────────────────

export type CreateServiceAccountFormValues = {
    readonly name: string
    readonly description: string
    readonly role: string
    readonly expiresInDays: string
}

export const EMPTY_CREATE_SERVICE_ACCOUNT_FORM: CreateServiceAccountFormValues =
    {
        name: '',
        description: '',
        role: 'viewer',
        expiresInDays: '',
    }

export type CreateServiceAccountFormErrors = Partial<
    Record<keyof CreateServiceAccountFormValues, string>
>

export function parseOptionalDays(
    raw: string,
    errorMessage: string
):
    | { readonly ok: true; readonly days: number | undefined }
    | {
          readonly ok: false
          readonly error: string
      } {
    const trimmed = raw.trim()
    if (trimmed === '') return { ok: true, days: undefined }
    if (!/^\d+$/.test(trimmed)) return { ok: false, error: errorMessage }
    const days = Number(trimmed)
    if (!Number.isInteger(days) || days < 1 || days > 365) {
        return { ok: false, error: errorMessage }
    }
    return { ok: true, days }
}

export function parseOptionalHours(
    raw: string,
    errorMessage: string
):
    | { readonly ok: true; readonly hours: number | undefined }
    | {
          readonly ok: false
          readonly error: string
      } {
    const trimmed = raw.trim()
    if (trimmed === '') return { ok: true, hours: undefined }
    if (!/^\d+$/.test(trimmed)) return { ok: false, error: errorMessage }
    const hours = Number(trimmed)
    if (!Number.isInteger(hours) || hours < 1 || hours > 72) {
        return { ok: false, error: errorMessage }
    }
    return { ok: true, hours }
}

export function validateCreateServiceAccountForm(
    values: CreateServiceAccountFormValues
): CreateServiceAccountFormErrors {
    const errors: CreateServiceAccountFormErrors = {}
    const name = values.name.trim()
    if (name === '')
        errors.name = SERVICE_ACCOUNTS_COPY.create.errors.nameRequired
    else if (name.length > 80) {
        errors.name = SERVICE_ACCOUNTS_COPY.create.errors.nameTooLong
    }
    if (values.description.trim().length > 500) {
        errors.description =
            SERVICE_ACCOUNTS_COPY.create.errors.descriptionTooLong
    }
    if (!isServiceAccountRole(values.role)) {
        errors.role = SERVICE_ACCOUNTS_COPY.create.errors.roleInvalid
    }
    const expiry = parseOptionalDays(
        values.expiresInDays,
        SERVICE_ACCOUNTS_COPY.create.errors.expiryInvalid
    )
    if (!expiry.ok) errors.expiresInDays = expiry.error
    return errors
}

export function buildCreateServiceAccountPayload(
    values: CreateServiceAccountFormValues
): OrganizationServiceAccountCreateBody {
    const description = values.description.trim()
    const expiry = parseOptionalDays(
        values.expiresInDays,
        SERVICE_ACCOUNTS_COPY.create.errors.expiryInvalid
    )
    return {
        name: values.name.trim(),
        role: values.role.trim(),
        ...(description === '' ? {} : { description }),
        ...(expiry.ok && expiry.days !== undefined
            ? { expiresInDays: expiry.days }
            : {}),
    }
}

// ── Token forms ─────────────────────────────────────────────────────────────

export type MintServiceAccountTokenFormValues = {
    readonly name: string
    readonly expiresInDays: string
}

export const EMPTY_MINT_TOKEN_FORM: MintServiceAccountTokenFormValues = {
    name: '',
    expiresInDays: '',
}

export type MintServiceAccountTokenFormErrors = Partial<
    Record<keyof MintServiceAccountTokenFormValues, string>
>

export function validateMintTokenForm(
    values: MintServiceAccountTokenFormValues
): MintServiceAccountTokenFormErrors {
    const errors: MintServiceAccountTokenFormErrors = {}
    if (values.name.trim().length > 100) {
        errors.name = SERVICE_ACCOUNTS_COPY.mint.errors.nameTooLong
    }
    const expiry = parseOptionalDays(
        values.expiresInDays,
        SERVICE_ACCOUNTS_COPY.mint.errors.expiryInvalid
    )
    if (!expiry.ok) errors.expiresInDays = expiry.error
    return errors
}

export function buildMintTokenPayload(
    values: MintServiceAccountTokenFormValues
): OrganizationServiceAccountMintTokenBody {
    const name = values.name.trim()
    const expiry = parseOptionalDays(
        values.expiresInDays,
        SERVICE_ACCOUNTS_COPY.mint.errors.expiryInvalid
    )
    return {
        ...(name === '' ? {} : { name }),
        ...(expiry.ok && expiry.days !== undefined
            ? { expiresInDays: expiry.days }
            : {}),
    }
}

export type RotateServiceAccountTokenFormValues = {
    readonly overlapHours: string
    readonly expiresInDays: string
}

export const EMPTY_ROTATE_TOKEN_FORM: RotateServiceAccountTokenFormValues = {
    overlapHours: '',
    expiresInDays: '',
}

export type RotateServiceAccountTokenFormErrors = Partial<
    Record<keyof RotateServiceAccountTokenFormValues, string>
>

export function validateRotateTokenForm(
    values: RotateServiceAccountTokenFormValues
): RotateServiceAccountTokenFormErrors {
    const errors: RotateServiceAccountTokenFormErrors = {}
    const overlap = parseOptionalHours(
        values.overlapHours,
        SERVICE_ACCOUNTS_COPY.rotate.errors.overlapInvalid
    )
    if (!overlap.ok) errors.overlapHours = overlap.error
    const expiry = parseOptionalDays(
        values.expiresInDays,
        SERVICE_ACCOUNTS_COPY.rotate.errors.expiryInvalid
    )
    if (!expiry.ok) errors.expiresInDays = expiry.error
    return errors
}

export function buildRotateTokenPayload(
    values: RotateServiceAccountTokenFormValues
): OrganizationServiceAccountRotateTokenBody {
    const overlap = parseOptionalHours(
        values.overlapHours,
        SERVICE_ACCOUNTS_COPY.rotate.errors.overlapInvalid
    )
    const expiry = parseOptionalDays(
        values.expiresInDays,
        SERVICE_ACCOUNTS_COPY.rotate.errors.expiryInvalid
    )
    return {
        ...(overlap.ok && overlap.hours !== undefined
            ? { overlapHours: overlap.hours }
            : {}),
        ...(expiry.ok && expiry.days !== undefined
            ? { expiresInDays: expiry.days }
            : {}),
    }
}

// ── Reveal-once summary ─────────────────────────────────────────────────────

export interface RevealableServiceAccountToken {
    readonly token: string
    readonly tokenId: string
    readonly tokenPrefix: string
}

export interface TokenRevealSummary {
    readonly token: string
    readonly tokenId: string
    readonly tokenPrefix: string
    readonly title: string
    readonly body: string
    readonly prefixLabel: string
    readonly tokenLabel: string
    readonly dismissLabel: string
}

/**
 * The reveal-once view of a freshly minted or rotated token. It carries only the raw value
 * returned once by the server and its display prefix — never a hash or stored secret.
 */
export function tokenRevealSummary(
    issued: RevealableServiceAccountToken
): TokenRevealSummary {
    return {
        token: issued.token,
        tokenId: issued.tokenId,
        tokenPrefix: issued.tokenPrefix,
        title: SERVICE_ACCOUNTS_COPY.reveal.title,
        body: SERVICE_ACCOUNTS_COPY.reveal.body,
        prefixLabel: SERVICE_ACCOUNTS_COPY.reveal.prefixLabel,
        tokenLabel: SERVICE_ACCOUNTS_COPY.reveal.tokenLabel,
        dismissLabel: SERVICE_ACCOUNTS_COPY.reveal.dismiss,
    }
}
