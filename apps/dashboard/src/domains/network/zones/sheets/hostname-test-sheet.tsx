'use client'

import { useCallback, useEffect, type ReactNode } from 'react'

import type {
    NetworkHostnameCheck,
    NetworkDnsRecord,
} from '@deployer/bff-contracts'
import {
    Button,
    InlineAlert,
    KeyValueList,
    Sheet,
    SheetContent,
    StatusMark,
    SkeletonCard,
    Time,
    errorMessage,
} from '@deployer/ui/dashboard'
import type { KeyValueItem } from '@deployer/ui/dashboard'

import { useCheckHostname } from '../../hooks'

/** The types whose name can be looked up and answered over HTTP. */
const TESTABLE: ReadonlySet<string> = new Set(['A', 'AAAA', 'CNAME'])

function verdict(
    check: NetworkHostnameCheck,
    expected: string | null
): { tone: 'live' | 'fault' | 'idle'; word: string; line: string } {
    if (check.outcome === 'notChecked') {
        return {
            tone: 'idle',
            word: 'Not checked',
            line:
                check.detail ??
                'The check could not run, so nothing is known about this name.',
        }
    }
    if (check.resolvedIps.length === 0) {
        return {
            tone: 'fault',
            word: 'Does not resolve',
            line: `No address answers for ${check.domain} right now. A change at the provider can take a while to spread.`,
        }
    }
    if (expected !== null && check.dnsMatch !== true) {
        return {
            tone: 'fault',
            word: 'Answers another address',
            line: `${check.domain} resolves, but not to ${expected}, the value this record holds.`,
        }
    }
    if (check.httpReachable === false) {
        return {
            tone: 'idle',
            word: 'Resolves, no HTTP answer',
            line: 'The name resolves, but nothing answered over HTTP. The DNS part is working.',
        }
    }
    return {
        tone: 'live',
        word: 'Answers',
        line:
            check.httpReachable === true
                ? 'The name resolves and answers over HTTP.'
                : 'The name resolves.',
    }
}

/**
 * Test one record's name: where it resolves, whether that matches the record, and whether HTTP
 * answers. A check that could not run says so; it is never drawn as a pass.
 */
export function HostnameTestSheet({
    record,
    onClose,
}: {
    record: NetworkDnsRecord
    onClose: () => void
}) {
    const check = useCheckHostname()
    const expected =
        record.type === 'A' || record.type === 'AAAA' ? record.content : null
    const { mutate } = check
    const run = useCallback(() => {
        mutate({
            domain: record.name,
            ...(expected === null ? {} : { expectedIp: expected }),
        })
    }, [mutate, record.name, expected])

    useEffect(() => {
        run()
    }, [run])

    const data = check.data
    const shown = data === undefined ? null : verdict(data, expected)

    let body: ReactNode
    if (check.isError) {
        body = (
            <InlineAlert tone="warn" title="The check did not run">
                {errorMessage(check.error)}
            </InlineAlert>
        )
    } else if (data === undefined || shown === null) {
        body = (
            <div role="status" aria-live="polite">
                <SkeletonCard lines={3} />
                <span className="sr-only">{`Checking ${record.name}`}</span>
            </div>
        )
    } else {
        const items: KeyValueItem[] = [
            { label: 'Name', value: data.domain, mono: true },
            {
                label: 'Resolves to',
                value:
                    data.resolvedIps.length === 0 ? (
                        'No address'
                    ) : (
                        <span className="font-mono break-all">
                            {data.resolvedIps.join(', ')}
                        </span>
                    ),
                hidden: data.outcome === 'notChecked',
            },
            {
                label: 'Matches the record',
                value:
                    data.dnsMatch === null ? null : data.dnsMatch ? (
                        <StatusMark tone="live" word="Yes" />
                    ) : (
                        <StatusMark tone="fault" word="No" />
                    ),
                hidden: data.dnsMatch === null,
            },
            {
                label: 'HTTP',
                value:
                    data.httpReachable === null
                        ? null
                        : data.httpReachable
                          ? `Answered${data.httpStatusCode === null ? '' : ` with ${String(data.httpStatusCode)}`}`
                          : 'Nothing answered',
                hidden: data.httpReachable === null,
            },
            {
                label: 'Detail',
                value: data.detail,
                hidden: data.detail === null,
            },
            { label: 'Checked', value: <Time value={data.checkedAt} /> },
        ]
        body = (
            <div className="space-y-4">
                <StatusMark tone={shown.tone} word={shown.word} />
                <p className="text-muted-foreground text-sm">{shown.line}</p>
                <KeyValueList items={items} />
            </div>
        )
    }

    return (
        <Sheet
            open
            onOpenChange={(next) => {
                if (!next) onClose()
            }}
        >
            <SheetContent
                title={`Test ${record.type} ${record.name}`}
                description="Looks the name up and tries HTTP on it. Nothing is changed at the provider."
                footer={
                    <>
                        <Button onClick={onClose}>Close</Button>
                        <Button
                            variant="primary"
                            loading={check.isPending}
                            onClick={run}
                        >
                            Check again
                        </Button>
                    </>
                }
            >
                {TESTABLE.has(record.type) ? (
                    body
                ) : (
                    <InlineAlert tone="info" title="Nothing to look up">
                        {`A ${record.type} record is not an address or an alias, so looking its name up would not test it.`}
                    </InlineAlert>
                )}
            </SheetContent>
        </Sheet>
    )
}
