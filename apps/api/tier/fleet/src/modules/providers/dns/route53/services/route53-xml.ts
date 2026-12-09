/**
 * Route 53 XML — the request body and the response shapes the adapter reads.
 *
 * Route 53 speaks XML over a REST API. Pulling the parsing into pure functions keeps the
 * service about HTTP/auth and makes the wire format testable without an AWS account.
 */

const decodeXml = (value: string): string =>
    value
        .replaceAll('&lt;', '<')
        .replaceAll('&gt;', '>')
        .replaceAll('&quot;', '"')
        .replaceAll('&apos;', "'")
        .replaceAll('&amp;', '&')

const escapeXml = (value: string): string =>
    value
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&apos;')

const tag = (xml: string, name: string): string | null => {
    const match = new RegExp(
        `<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`
    ).exec(xml)
    return match?.[1] === undefined ? null : decodeXml(match[1])
}

const tags = (xml: string, name: string): string[] => {
    const pattern = new RegExp(
        `<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`,
        'g'
    )
    return [...xml.matchAll(pattern)].map((match) => decodeXml(match[1] ?? ''))
}

/** Trailing dots are the wire format, never the operator's spelling. */
const cleanName = (value: string): string => value.replace(/\.$/, '')

export type Route53HostedZone = {
    readonly id: string
    readonly name: string
    readonly nameServers: readonly string[]
}

export type Route53RecordSet = {
    readonly name: string
    readonly type: string
    readonly ttl: number
    readonly contents: readonly string[]
    readonly alias: {
        readonly dnsName: string
        readonly hostedZoneId: string
    } | null
}

export function parseHostedZones(xml: string): Route53HostedZone[] {
    const zones = tags(xml, 'HostedZone')
    return zones.map((zone) => {
        const rawId = tag(zone, 'Id') ?? ''
        const delegation = tag(zone, 'DelegationSet')
        const nameServers =
            delegation === null ? null : tag(delegation, 'NameServers')
        return {
            // The API answers `/hostedzone/Z…`; the path segment is the id.
            id: rawId.split('/').filter(Boolean).at(-1) ?? rawId,
            name: cleanName(tag(zone, 'Name') ?? ''),
            nameServers:
                nameServers === null
                    ? []
                    : tags(nameServers, 'Name').map(cleanName),
        }
    })
}

export function parseResourceRecordSets(xml: string): Route53RecordSet[] {
    return tags(xml, 'ResourceRecordSet').map((record) => {
        const alias = tag(record, 'AliasTarget')
        const aliasDnsName = alias === null ? null : tag(alias, 'DNSName')
        const aliasZone = alias === null ? null : tag(alias, 'HostedZoneId')
        return {
            name: cleanName(tag(record, 'Name') ?? ''),
            type: tag(record, 'Type') ?? 'TXT',
            ttl: Number(tag(record, 'TTL') ?? '300'),
            contents: tags(record, 'Value').map(cleanName),
            alias:
                aliasDnsName === null || aliasZone === null
                    ? null
                    : {
                          dnsName: cleanName(aliasDnsName),
                          hostedZoneId: aliasZone,
                      },
        }
    })
}

export function parseChangeInfo(xml: string): {
    id: string | null
    status: string | null
} {
    return {
        id: tag(xml, 'Id'),
        status: tag(xml, 'Status'),
    }
}

export type Route53Change = {
    readonly action: 'CREATE' | 'UPSERT' | 'DELETE'
    readonly name: string
    readonly type: string
    readonly ttl?: number
    readonly contents?: readonly string[]
    readonly alias?: {
        readonly dnsName: string
        readonly hostedZoneId: string
    }
    readonly comment?: string
}

/** One `ChangeResourceRecordSets` request. Exactly one of `contents`/`alias` is set. */
export function buildChangeBatchXml(change: Route53Change): string {
    const record =
        change.alias === undefined
            ? [
                  `<Name>${escapeXml(change.name)}</Name>`,
                  `<Type>${escapeXml(change.type)}</Type>`,
                  `<TTL>${String(change.ttl ?? 300)}</TTL>`,
                  `<ResourceRecords>${(change.contents ?? [])
                      .map(
                          (content) =>
                              `<ResourceRecord><Value>${escapeXml(content)}</Value></ResourceRecord>`
                      )
                      .join('')}</ResourceRecords>`,
              ].join('')
            : [
                  `<Name>${escapeXml(change.name)}</Name>`,
                  `<Type>${escapeXml(change.type)}</Type>`,
                  `<AliasTarget><HostedZoneId>${escapeXml(change.alias.hostedZoneId)}</HostedZoneId><DNSName>${escapeXml(change.alias.dnsName)}</DNSName><EvaluateTargetHealth>false</EvaluateTargetHealth></AliasTarget>`,
              ].join('')
    return [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<ChangeResourceRecordSetsRequest xmlns="https://route53.amazonaws.com/doc/2013-04-01/">',
        '<ChangeBatch>',
        change.comment === undefined
            ? ''
            : `<Comment>${escapeXml(change.comment)}</Comment>`,
        '<Changes><Change>',
        `<Action>${change.action}</Action>`,
        `<ResourceRecordSet>${record}</ResourceRecordSet>`,
        '</Change></Changes>',
        '</ChangeBatch>',
        '</ChangeResourceRecordSetsRequest>',
    ].join('')
}
