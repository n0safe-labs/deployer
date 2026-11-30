'use client'

import { Check, Database, HardDrive, Loader2, TriangleAlert } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import type { SetupWizardApi } from '@deployer/ui/components/setup/types'

import { ChoiceGroup, Field, Heading, IconInput } from '../ui'
import { isPostgresUrl } from '../validation'

import type { DatabaseMode, Draft } from '../machine'

interface Props {
    draft: Draft
    patch: (patch: Partial<Draft>) => void
    api: SetupWizardApi
    /** Lets the shell hold Continue while a connection check is running. */
    onChecking: (checking: boolean) => void
}

type Probe =
    | { state: 'idle' }
    | { state: 'checking' }
    | { state: 'ok'; detail: string }
    | { state: 'fail'; detail: string }

export function DatabaseStep({ draft, patch, api, onChecking }: Props) {
    const { useProbeDatabase, getErrorMessage } = api
    const probe = useProbeDatabase()
    // The mutation object changes every render; a ref keeps the debounced effect
    // from restarting on each one.
    const probeRef = useRef(probe)
    useEffect(() => {
        probeRef.current = probe
    })

    const [check, setCheck] = useState<Probe>({ state: 'idle' })
    const url = draft.database.url.trim()
    const existing = draft.database.mode === 'existing'

    useEffect(() => {
        if (!existing || url === '' || !isPostgresUrl(url)) {
            setCheck({ state: 'idle' })
            return
        }
        setCheck({ state: 'checking' })
        let cancelled = false
        const handle = setTimeout(() => {
            probeRef.current.mutate(url, {
                onSuccess: (result) => {
                    if (cancelled) return
                    setCheck(
                        result.reachable
                            ? {
                                  state: 'ok',
                                  detail: result.latencyMs
                                      ? `Connected (${String(result.latencyMs)} ms)`
                                      : 'Connected',
                              }
                            : {
                                  state: 'fail',
                                  detail: result.error?.trim() || 'Not reachable',
                              }
                    )
                },
                onError: (error) => {
                    if (cancelled) return
                    setCheck({ state: 'fail', detail: getErrorMessage(error) })
                },
            })
        }, 500)
        return () => {
            cancelled = true
            clearTimeout(handle)
        }
    }, [existing, url, getErrorMessage])

    const checking = check.state === 'checking'
    useEffect(() => {
        onChecking(checking)
    }, [checking, onChecking])
    // Leaving the step must not leave Continue held by a check that no longer runs.
    useEffect(
        () => () => {
            onChecking(false)
        },
        [onChecking]
    )

    const formatError =
        existing && url !== '' && !isPostgresUrl(url)
            ? 'The connection string must start with postgresql://'
            : undefined

    return (
        <div className="flex flex-col gap-6">
            <Heading
                eyebrow="Database"
                title="Where should the data live?"
                description="The platform keeps its state in PostgreSQL."
            />
            <ChoiceGroup<DatabaseMode>
                label="Database"
                value={draft.database.mode}
                onChange={(mode) => {
                    patch({ database: { ...draft.database, mode } })
                }}
                options={[
                    {
                        value: 'managed',
                        icon: HardDrive,
                        badge: 'Default',
                        title: 'Managed PostgreSQL',
                        description:
                            'We create and run one on this machine. Nothing to configure.',
                        detail: 'Stored at /var/lib/mesh/pgdata, listens on 127.0.0.1:5432, password generated for you, PostgreSQL 16.',
                    },
                    {
                        value: 'existing',
                        icon: Database,
                        title: 'Existing PostgreSQL',
                        description: 'Connect to a database you already run.',
                    },
                ]}
            />
            {existing ? (
                <div className="flex flex-col gap-3">
                    <Field
                        id="setup-db-url"
                        label="Connection string"
                        hint="Format: postgresql://user:password@host:5432/database"
                        error={formatError}
                    >
                        <IconInput
                            id="setup-db-url"
                            icon={Database}
                            hasHint
                            invalid={formatError !== undefined}
                            value={draft.database.url}
                            onChange={(event) => {
                                patch({
                                    database: {
                                        ...draft.database,
                                        url: event.target.value,
                                    },
                                })
                            }}
                            placeholder="postgresql://user:pass@host:5432/db"
                            className="font-mono text-xs"
                            autoComplete="off"
                            autoCapitalize="none"
                            spellCheck={false}
                        />
                    </Field>
                    <p
                        role="status"
                        aria-live="polite"
                        className="flex min-h-5 items-start gap-2 text-xs"
                    >
                        {check.state === 'checking' ? (
                            <>
                                <Loader2 className="mt-0.5 size-3.5 animate-spin" aria-hidden="true" />
                                <span className="text-muted-foreground">Checking the connection…</span>
                            </>
                        ) : null}
                        {check.state === 'ok' ? (
                            <>
                                <Check className="mt-0.5 size-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                                <span className="text-emerald-600 dark:text-emerald-400">{check.detail}</span>
                            </>
                        ) : null}
                        {check.state === 'fail' ? (
                            <>
                                <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-amber-500" aria-hidden="true" />
                                <span className="text-muted-foreground">
                                    Could not verify this from the node: {check.detail}. If the
                                    database is on another machine, use its reachable address, or
                                    continue anyway.
                                </span>
                            </>
                        ) : null}
                    </p>
                </div>
            ) : null}
        </div>
    )
}
