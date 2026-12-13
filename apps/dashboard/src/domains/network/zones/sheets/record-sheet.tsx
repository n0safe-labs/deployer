'use client'

import { useDebouncedValue } from '@tanstack/react-pacer'
import { useEffect, useRef, useState } from 'react'

import type { NetworkDnsRecord } from '@deployer/bff-contracts'
import {
    Checkbox,
    Field,
    FormSheet,
    InlineAlert,
    Select,
    Switch,
    TextInput,
    Textarea,
    errorMessage,
    useFormState,
} from '@deployer/ui/dashboard'

import {
    useCreateDnsRecord,
    useNetworkDnsRecordCheck,
    useNetworkPublicIp,
    useUpdateDnsRecord,
} from '../../hooks'
import { RECORD_TYPES, contentError } from '../../core/records'

import {
    DMARC_POLICIES,
    PRESETS,
    SPF_INCLUDES,
    SPF_POLICIES,
    VERIFY_DEFAULT_NAME,
    buildPreset,
    type DmarcPolicy,
    type PresetId,
    type SpfPolicy,
} from '../models/presets'
import {
    conflictNote,
    recordNameError,
    recordPreview,
    supportsProxy,
    toFqdn,
    ttlChoices,
} from '../models/zone-model'

const TYPE_BLURB = {
    A: 'Points a name at an IPv4 address.',
    AAAA: 'Points a name at an IPv6 address.',
    CNAME: 'Makes a name an alias of another hostname.',
    TXT: 'Free text, often used to prove you own the domain.',
} as const

const VALUE_LABEL = {
    A: 'IPv4 address',
    AAAA: 'IPv6 address',
    CNAME: 'Target hostname',
    TXT: 'Text',
} as const

const VALUE_EXAMPLE = {
    A: '203.0.113.10',
    AAAA: '2001:db8::1',
    CNAME: 'target.example.com',
} as const

/** A value that settles after the person stops typing, so a request is not made per keystroke. */
function useDebounced<T>(value: T, ms: number): T {
    const [debounced] = useDebouncedValue(value, { wait: ms })
    return debounced
}

/**
 * Add a record, or change one, in one sheet. The fields follow the type: an IPv4 address for A, an
 * IPv6 address for AAAA, a hostname for CNAME, text for TXT. Every problem is named as it is typed,
 * a sentence says what saving will do, and a new record is checked against what the name answers
 * now before anything is written. An existing record keeps its type and name.
 */
export function RecordSheet({
    providerId,
    zoneId,
    zoneName,
    providerLabel,
    record,
    onClose,
}: {
    providerId: string
    zoneId: string
    zoneName: string
    /** The account's kind in words, for the proxy sentence. */
    providerLabel: string
    record: NetworkDnsRecord | null
    onClose: () => void
}) {
    const create = useCreateDnsRecord()
    const update = useUpdateDnsRecord()
    const editing = record !== null
    const initialType =
        RECORD_TYPES.find((entry) => entry === record?.type) ?? 'A'
    const form = useFormState({
        initial: {
            type: initialType,
            name: record?.name ?? '',
            content: record?.content ?? '',
            ttl: record === null ? '1' : String(record.ttl),
            proxied: record?.proxied ?? false,
        },
        validate: (values) => {
            const entry = RECORD_TYPES.find(
                (candidate) => candidate === values.type
            )
            const errors: Partial<Record<'name' | 'content', string>> = {}
            if (!editing) {
                const name = recordNameError(values.name, zoneName)
                if (name !== undefined) errors.name = name
            }
            const content =
                entry === undefined
                    ? undefined
                    : contentError(entry, values.content)
            if (content !== undefined) errors.content = content
            return errors
        },
    })

    // A preset fills the fields and nothing more: they stay editable, and the sheet's own checks
    // run on what the fields hold afterwards.
    const [preset, setPreset] = useState<PresetId | 'none'>('none')
    const [presetNote, setPresetNote] = useState<{
        tone: 'info' | 'warn'
        text: string
    } | null>(null)
    const [spfIncludes, setSpfIncludes] = useState<string[]>([
        '_spf.google.com',
    ])
    const [spfPolicy, setSpfPolicy] = useState<SpfPolicy>('~all')
    const [dmarcPolicy, setDmarcPolicy] = useState<DmarcPolicy>('none')
    const [dmarcReport, setDmarcReport] = useState('')
    const publicIp = useNetworkPublicIp(preset === 'platform' && !editing)
    const formRef = useRef(form)
    useEffect(() => {
        formRef.current = form
    }, [form])

    const applyPreset = (
        id: PresetId,
        over: Partial<Parameters<typeof buildPreset>[1]> = {}
    ) => {
        const address =
            over.publicIp !== undefined
                ? over.publicIp
                : (publicIp.data?.ip ?? null)
        if (id === 'platform' && address === null && !publicIp.isError) {
            setPresetNote({
                tone: 'info',
                text: 'Reading the address this platform reaches the internet from. The fields fill in when it arrives.',
            })
            return
        }
        const built = buildPreset(id, {
            zoneName,
            publicIp: address,
            spfIncludes,
            spfPolicy,
            dmarcPolicy,
            dmarcReportTo: dmarcReport,
            verifyName: '',
            verifyContent: '',
            ...over,
        })
        if (!built.ok) {
            setPresetNote({ tone: 'warn', text: built.reason })
            return
        }
        setPresetNote({ tone: 'info', text: built.summary })
        formRef.current.setValues({
            type: built.values.type,
            name: built.values.name,
            content: built.values.content,
            ttl: built.values.ttl,
            proxied: built.values.proxied,
        })
    }

    // The platform's address is read after the preset is chosen; fill the fields once it arrives.
    useEffect(() => {
        if (preset !== 'platform') return
        const address = publicIp.data?.ip ?? null
        if (address === null) return
        // eslint-disable-next-line react-hooks/set-state-in-effect -- the public-address read fills the form when it settles
        applyPreset('platform', { publicIp: address })
        // Runs when the read settles, not on every keystroke.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [preset, publicIp.data?.ip])

    useEffect(() => {
        if (preset !== 'platform' || !publicIp.isError) return
        // eslint-disable-next-line react-hooks/set-state-in-effect -- the failed public-address read adds one warning
        setPresetNote({
            tone: 'warn',
            text: 'The address this platform reaches the internet from could not be read. Add the record by hand, or try again in a moment.',
        })
    }, [preset, publicIp.isError])

    const type = RECORD_TYPES.find((entry) => entry === form.values.type) ?? 'A'
    const proxyable = supportsProxy(type)
    const proxied = proxyable && form.values.proxied
    const ttl = proxied ? 1 : Number(form.values.ttl)
    const fqdn =
        record === null ? toFqdn(form.values.name, zoneName) : record.name
    const complete =
        form.errors.name === undefined && form.errors.content === undefined

    // Errors show as soon as there is something to judge; an empty field waits for blur or submit.
    const liveError = (key: 'name' | 'content'): string | undefined =>
        form.values[key].trim() === '' ? form.error(key) : form.errors[key]

    // What the name answers now, asked once the typed name settles. Only for a new record.
    const checkName = useDebounced(
        !editing && form.errors.name === undefined ? fqdn : '',
        400
    )
    const check = useNetworkDnsRecordCheck(
        { providerId, zoneId, recordName: checkName },
        !editing && checkName !== ''
    )
    const checking = check.isFetching || checkName !== fqdn
    const checked = check.data
    const note =
        editing || !complete || checking
            ? null
            : check.isError
              ? {
                    kind: 'unknown' as const,
                    text: 'Could not check what this name answers now. You can still add the record.',
                }
              : checked === undefined
                ? null
                : conflictNote(checked, { type, content: form.values.content })

    const pending = create.pending || update.pending
    const failure = create.error ?? update.error

    return (
        <FormSheet
            open
            size="lg"
            onOpenChange={(next) => {
                if (!next) onClose()
            }}
            title={
                record === null
                    ? 'Add a record'
                    : `Edit ${record.type} ${record.name}`
            }
            description={`Written to ${zoneName}.`}
            submitLabel={record === null ? 'Add the record' : 'Save the record'}
            submitDisabled={note?.kind === 'duplicate'}
            pending={pending}
            onSubmit={form.submit((values) => {
                const body = {
                    providerId,
                    zoneId,
                    type,
                    name: fqdn,
                    content: values.content.trim(),
                    ttl,
                    ...(proxyable ? { proxied: values.proxied } : {}),
                }
                if (record === null) create.mutate(body, { onSuccess: onClose })
                else
                    update.mutate(
                        { ...body, id: record.id },
                        { onSuccess: onClose }
                    )
            })}
            error={failure ? errorMessage(failure) : undefined}
        >
            {editing ? null : (
                <>
                    <Field
                        label="Start from"
                        hint="A preset fills the fields below. You can change anything afterwards."
                    >
                        <Select
                            value={preset}
                            onValueChange={(next) => {
                                if (next === 'none') {
                                    setPreset('none')
                                    setPresetNote(null)
                                    return
                                }
                                const chosen = PRESETS.find(
                                    (entry) => entry.id === next
                                )
                                if (chosen === undefined) return
                                setPreset(chosen.id)
                                applyPreset(chosen.id)
                            }}
                            options={[
                                {
                                    value: 'none',
                                    label: 'Nothing: fill in the fields myself',
                                },
                                ...PRESETS.map((entry) => ({
                                    value: entry.id,
                                    label: entry.label,
                                })),
                            ]}
                        />
                    </Field>

                    {preset === 'spf' ? (
                        <>
                            <Field
                                label="Mail providers to allow"
                                hint="Each one adds an include to the record."
                            >
                                <div className="space-y-2">
                                    {SPF_INCLUDES.map((entry) => (
                                        <Checkbox
                                            key={entry.value}
                                            checked={spfIncludes.includes(
                                                entry.include
                                            )}
                                            label={entry.label}
                                            onCheckedChange={(next) => {
                                                const list = next
                                                    ? [
                                                          ...spfIncludes,
                                                          entry.include,
                                                      ]
                                                    : spfIncludes.filter(
                                                          (value) =>
                                                              value !==
                                                              entry.include
                                                      )
                                                setSpfIncludes(list)
                                                applyPreset('spf', {
                                                    spfIncludes: list,
                                                })
                                            }}
                                        />
                                    ))}
                                </div>
                            </Field>
                            <Field label="Policy for other senders">
                                <Select
                                    value={spfPolicy}
                                    onValueChange={(next) => {
                                        const chosen = SPF_POLICIES.find(
                                            (entry) => entry.value === next
                                        )
                                        if (chosen === undefined) return
                                        setSpfPolicy(chosen.value)
                                        applyPreset('spf', {
                                            spfPolicy: chosen.value,
                                        })
                                    }}
                                    options={SPF_POLICIES.map((entry) => ({
                                        value: entry.value,
                                        label: entry.label,
                                    }))}
                                />
                            </Field>
                        </>
                    ) : null}

                    {preset === 'dmarc' ? (
                        <>
                            <Field
                                label="Policy"
                                hint="What receivers do with mail that fails the checks."
                            >
                                <Select
                                    value={dmarcPolicy}
                                    onValueChange={(next) => {
                                        const chosen = DMARC_POLICIES.find(
                                            (entry) => entry.value === next
                                        )
                                        if (chosen === undefined) return
                                        setDmarcPolicy(chosen.value)
                                        applyPreset('dmarc', {
                                            dmarcPolicy: chosen.value,
                                        })
                                    }}
                                    options={DMARC_POLICIES.map((entry) => ({
                                        value: entry.value,
                                        label: entry.label,
                                    }))}
                                />
                            </Field>
                            <Field
                                label="Report address"
                                hint="Optional. One address, such as dmarc@example.com; the record asks for reports there."
                            >
                                <TextInput
                                    value={dmarcReport}
                                    onChange={(event) => {
                                        const next = event.target.value
                                        setDmarcReport(next)
                                        applyPreset('dmarc', {
                                            dmarcReportTo: next,
                                        })
                                    }}
                                    autoComplete="off"
                                    autoCapitalize="none"
                                    spellCheck={false}
                                    mono
                                />
                            </Field>
                        </>
                    ) : null}

                    {preset === 'verification' ? (
                        <p className="text-muted-foreground text-sm">
                            {`Type the name and the value below. ${VERIFY_DEFAULT_NAME} is filled in as a starting name.`}
                        </p>
                    ) : null}

                    {presetNote === null ? null : presetNote.tone === 'warn' ? (
                        <InlineAlert
                            tone="warn"
                            title="This preset cannot be filled in"
                        >
                            {presetNote.text}
                        </InlineAlert>
                    ) : (
                        <p
                            className="text-muted-foreground text-sm"
                            aria-live="polite"
                        >
                            {presetNote.text}
                        </p>
                    )}
                </>
            )}

            <Field
                label="Type"
                hint={
                    editing
                        ? 'The type cannot change. Delete the record and add another to use a different type.'
                        : TYPE_BLURB[type]
                }
            >
                <Select
                    value={form.values.type}
                    onValueChange={(next) => {
                        form.set('type', next as typeof form.values.type)
                    }}
                    options={RECORD_TYPES.map((entry) => ({
                        value: entry,
                        label: entry,
                    }))}
                    disabled={editing}
                />
            </Field>
            <Field
                label="Name"
                hint={
                    editing
                        ? 'The name cannot change. Delete the record and add another to use a different name.'
                        : `Type shop for shop.${zoneName}, or @ for ${zoneName} itself.`
                }
                error={liveError('name')}
                required
            >
                <TextInput
                    {...form.bind('name')}
                    autoComplete="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    mono
                    disabled={editing}
                />
            </Field>
            <Field
                label={VALUE_LABEL[type]}
                error={liveError('content')}
                required
            >
                {type === 'TXT' ? (
                    <Textarea
                        {...form.bind('content')}
                        mono
                        rows={3}
                        spellCheck={false}
                    />
                ) : (
                    <TextInput
                        {...form.bind('content')}
                        autoComplete="off"
                        autoCapitalize="off"
                        spellCheck={false}
                        mono
                        placeholder={VALUE_EXAMPLE[type]}
                    />
                )}
            </Field>
            {proxyable ? (
                <Switch
                    checked={form.values.proxied}
                    onCheckedChange={(next) => {
                        form.set('proxied', next)
                    }}
                    label={`Proxied through ${providerLabel}`}
                    description={`Visitors reach ${providerLabel} first, which forwards them to the value above. Off, the name answers with the value directly.`}
                />
            ) : null}
            <Field
                label="TTL"
                hint={
                    proxied
                        ? 'A proxied record always uses Automatic.'
                        : 'How long other servers may keep the answer before asking again.'
                }
            >
                <Select
                    value={proxied ? '1' : form.values.ttl}
                    onValueChange={(next) => {
                        form.set('ttl', next)
                    }}
                    options={ttlChoices(record?.ttl)}
                    disabled={proxied}
                />
            </Field>

            {!editing && complete ? (
                <div aria-live="polite">
                    {checking ? (
                        <p className="text-muted-foreground text-sm">
                            Checking what this name answers now
                        </p>
                    ) : note === null ? null : note.kind === 'duplicate' ||
                      note.kind === 'conflict' ? (
                        <InlineAlert
                            tone="warn"
                            title={
                                note.kind === 'duplicate'
                                    ? 'This record already exists'
                                    : 'This name already answers'
                            }
                        >
                            {note.text}
                        </InlineAlert>
                    ) : (
                        <p className="text-muted-foreground text-sm">
                            {note.text}
                        </p>
                    )}
                </div>
            ) : null}

            <div className="bg-muted rounded-lg px-3 py-2.5" aria-live="polite">
                <p className="text-muted-foreground text-sm">
                    What saving does
                </p>
                <p className="text-sm font-medium break-words">
                    {complete
                        ? recordPreview({
                              mode: editing ? 'edit' : 'create',
                              type,
                              fqdn,
                              content: form.values.content,
                              proxied,
                              ttl,
                              providerLabel,
                          })
                        : 'Fill in the name and the value to see what will be written.'}
                </p>
            </div>
        </FormSheet>
    )
}
