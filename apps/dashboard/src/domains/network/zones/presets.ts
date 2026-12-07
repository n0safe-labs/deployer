import type { NetworkDnsRecordType } from '@deployer/bff-contracts'

/**
 * The records people add most often, built once and previewed in the record sheet.
 *
 * A preset only fills the form: every field stays editable, and the sheet's own preview and
 * conflict check run on whatever the fields hold afterwards. Nothing here writes anything, and a
 * preset that cannot be built says why instead of guessing a value.
 */

export const PRESET_IDS = [
    'platform',
    'www',
    'spf',
    'dmarc',
    'verification',
] as const
export type PresetId = (typeof PRESET_IDS)[number]

export interface PresetValues {
    type: NetworkDnsRecordType
    /** The name as typed in the form: `@` for the zone itself, no zone suffix. */
    name: string
    content: string
    /** The form's TTL value: `1` is automatic. */
    ttl: string
    proxied: boolean
}

export interface PresetDefinition {
    id: PresetId
    label: string
    blurb: string
}

export const PRESETS: readonly PresetDefinition[] = [
    {
        id: 'platform',
        label: 'Point the zone at this platform',
        blurb: 'An A record at the zone itself, with the address the platform reaches the internet from.',
    },
    {
        id: 'www',
        label: 'www → the zone itself',
        blurb: 'A CNAME from www to the zone, so both answer the same.',
    },
    {
        id: 'spf',
        label: 'Email: SPF',
        blurb: 'A TXT record that says which servers may send mail for this domain.',
    },
    {
        id: 'dmarc',
        label: 'Email: DMARC',
        blurb: 'A TXT record at _dmarc that says what to do with mail that fails the checks.',
    },
    {
        id: 'verification',
        label: 'Verification TXT',
        blurb: 'A free TXT record at a name you choose, to prove the domain is yours.',
    },
]

/** The mail providers whose SPF include can be added with a click. A short fixed list on purpose. */
export const SPF_INCLUDES: readonly {
    value: string
    label: string
    include: string
}[] = [
    { value: 'google', label: 'Google Workspace', include: '_spf.google.com' },
    {
        value: 'microsoft',
        label: 'Microsoft 365',
        include: 'spf.protection.outlook.com',
    },
]

export type SpfPolicy = '~all' | '-all'

export const SPF_POLICIES: readonly { value: SpfPolicy; label: string }[] = [
    {
        value: '~all',
        label: 'Soft fail (recommended): mark mail from other servers, do not reject it',
    },
    {
        value: '-all',
        label: 'Hard fail: reject mail from servers this record does not list',
    },
]

/** `v=spf1 include:… ~all`. An empty include list gives `v=spf1 ~all`, which allows nothing else. */
export function spfRecord(
    includes: readonly string[],
    policy: SpfPolicy
): string {
    const parts = includes
        .map((include) => `include:${include.trim()}`)
        .filter((part) => part !== 'include:')
    return ['v=spf1', ...parts, policy].join(' ')
}

export type DmarcPolicy = 'none' | 'quarantine' | 'reject'

export const DMARC_POLICIES: readonly { value: DmarcPolicy; label: string }[] =
    [
        { value: 'none', label: 'None: report only, deliver everything' },
        {
            value: 'quarantine',
            label: 'Quarantine: keep mail that fails out of the inbox',
        },
        { value: 'reject', label: 'Reject: refuse mail that fails' },
    ]

/** A single address, no display name, no list: the only thing an rua tag accepts here. */
export function isEmailLike(value: string): boolean {
    const trimmed = value.trim()
    return (
        /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(trimmed) && trimmed.length <= 254
    )
}

/** `v=DMARC1; p=…`, with an optional `rua` report address. An invalid address is a reason, not silence. */
export function dmarcRecord(
    policy: DmarcPolicy,
    reportTo: string
): { ok: true; text: string } | { ok: false; reason: string } {
    const address = reportTo.trim()
    if (address !== '' && !isEmailLike(address)) {
        return {
            ok: false,
            reason: 'The report address is not an email address, such as dmarc@example.com',
        }
    }
    const text = `v=DMARC1; p=${policy}${address === '' ? '' : `; rua=mailto:${address}`}`
    return { ok: true, text }
}

export interface PresetContext {
    zoneName: string
    /** The address the API reaches the internet from; null when it could not be read. */
    publicIp: string | null
    spfIncludes: readonly string[]
    spfPolicy: SpfPolicy
    dmarcPolicy: DmarcPolicy
    dmarcReportTo: string
    verifyName: string
    verifyContent: string
}

export type PresetOutcome =
    | { ok: true; values: PresetValues; summary: string }
    | { ok: false; reason: string }

export const VERIFY_DEFAULT_NAME = '_deployer-verify'

export function buildPreset(id: PresetId, ctx: PresetContext): PresetOutcome {
    switch (id) {
        case 'platform': {
            if (ctx.publicIp === null) {
                return {
                    ok: false,
                    reason: 'The address this platform reaches the internet from could not be read, so there is nothing to point the record at. Add the record by hand, or try again in a moment.',
                }
            }
            return {
                ok: true,
                values: {
                    type: 'A',
                    name: '@',
                    content: ctx.publicIp,
                    ttl: '1',
                    proxied: false,
                },
                summary: `@ (${ctx.zoneName}) answers with ${ctx.publicIp}, the address the platform reaches the internet from.`,
            }
        }
        case 'www': {
            return {
                ok: true,
                values: {
                    type: 'CNAME',
                    name: 'www',
                    content: ctx.zoneName,
                    ttl: '1',
                    proxied: false,
                },
                summary: `www.${ctx.zoneName} answers with whatever ${ctx.zoneName} answers.`,
            }
        }
        case 'spf': {
            const text = spfRecord(ctx.spfIncludes, ctx.spfPolicy)
            return {
                ok: true,
                values: {
                    type: 'TXT',
                    name: '@',
                    content: text,
                    ttl: '1',
                    proxied: false,
                },
                summary: `Mail for ${ctx.zoneName}: ${text}`,
            }
        }
        case 'dmarc': {
            const built = dmarcRecord(ctx.dmarcPolicy, ctx.dmarcReportTo)
            if (!built.ok) return built
            return {
                ok: true,
                values: {
                    type: 'TXT',
                    name: '_dmarc',
                    content: built.text,
                    ttl: '1',
                    proxied: false,
                },
                summary: `Mail reports for ${ctx.zoneName} are governed by ${built.text}`,
            }
        }
        case 'verification': {
            const name =
                ctx.verifyName.trim() === ''
                    ? VERIFY_DEFAULT_NAME
                    : ctx.verifyName.trim()
            return {
                ok: true,
                values: {
                    type: 'TXT',
                    name,
                    content: ctx.verifyContent.trim(),
                    ttl: '1',
                    proxied: false,
                },
                summary: `${name}.${ctx.zoneName} answers with the text you paste below.`,
            }
        }
    }
}
