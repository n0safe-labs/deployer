'use client'

import { useState } from 'react'

import {
    Button,
    Field,
    InlineAlert,
    Panel,
    Select,
    StatusMark,
    Switch,
    TextInput,
} from '@deployer/ui/dashboard'

import { useMfaPolicy, useUpdateMfaPolicy } from '@/domains/identity-sso/hooks'

const FACTORS = [
    { value: 'either', label: 'TOTP or passkey' },
    { value: 'totp', label: 'TOTP (passkey also counts)' },
    { value: 'passkey', label: 'Passkey only (phishing-resistant)' },
] as const

function splitList(value: string): string[] {
    return value
        .split(/[\s,]+/)
        .map((entry) => entry.trim())
        .filter((entry) => entry !== '')
}

/**
 * The organisation's sign-in factor policy (`AUTH-064`).
 *
 * Enforced by the capability store: an account in a named role keeps reads and loses every mutating or disclosing
 * capability until it enrols the factor. Reads stay open on purpose — the person must be able to reach the screen that
 * enrols them.
 */
export function MfaPolicyPanel() {
    const query = useMfaPolicy()
    const update = useUpdateMfaPolicy()
    const data = query.data

    const [enabled, setEnabled] = useState<boolean | null>(null)
    const [factor, setFactor] = useState<'totp' | 'passkey' | 'either' | null>(
        null
    )
    const [roles, setRoles] = useState<string | null>(null)
    const [projects, setProjects] = useState<string | null>(null)

    const currentEnabled = enabled ?? data?.enabled ?? false
    const currentFactor = factor ?? data?.factor ?? 'either'
    const currentRoles = roles ?? data?.roles.join(', ') ?? ''
    const currentProjects = projects ?? data?.projects.join(', ') ?? ''
    const dirty =
        enabled !== null ||
        factor !== null ||
        roles !== null ||
        projects !== null

    const save = () => {
        update.mutate(
            {
                enabled: currentEnabled,
                factor: currentFactor,
                roles: splitList(currentRoles),
                projects: splitList(currentProjects),
            },
            {
                onSuccess: () => {
                    setEnabled(null)
                    setFactor(null)
                    setRoles(null)
                    setProjects(null)
                },
            }
        )
    }

    return (
        <Panel
            title="Sign-in factor policy"
            description="Require multi-factor sign-in or a passkey for named roles. Reads stay available so an account can enrol."
            padded
        >
            <div className="space-y-4">
                {query.isError && data === undefined ? (
                    <InlineAlert
                        tone="danger"
                        title="Could not read the policy"
                    >
                        {query.error instanceof Error
                            ? query.error.message
                            : 'The identity service refused the read.'}
                    </InlineAlert>
                ) : null}
                <div className="flex flex-wrap items-center gap-6">
                    <Switch
                        checked={currentEnabled}
                        onCheckedChange={(value) => {
                            setEnabled(value)
                        }}
                        label="Require a second factor"
                    />
                    <StatusMark
                        tone={data?.enabled === true ? 'live' : 'idle'}
                        word={data?.enabled === true ? 'Enforced' : 'Off'}
                    />
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                    <Field
                        label="Factor"
                        hint="A passkey satisfies every option; a TOTP code never satisfies “passkey only”."
                    >
                        <Select
                            value={currentFactor}
                            onValueChange={(value) => {
                                setFactor(
                                    value as 'totp' | 'passkey' | 'either'
                                )
                            }}
                            options={[...FACTORS]}
                        />
                    </Field>
                    <Field
                        label="Roles"
                        hint="Comma separated platform roles. Empty means every role."
                    >
                        <TextInput
                            value={currentRoles}
                            onChange={(event) => {
                                setRoles(event.target.value)
                            }}
                            placeholder="superAdmin, admin"
                        />
                    </Field>
                    <Field
                        label="Projects"
                        hint="Comma separated project ids. Empty means every project."
                    >
                        <TextInput
                            value={currentProjects}
                            onChange={(event) => {
                                setProjects(event.target.value)
                            }}
                            placeholder="a1b2c3d4-…"
                        />
                    </Field>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <Button
                        variant="primary"
                        loading={update.isPending}
                        disabled={!dirty || query.isPending}
                        onClick={save}
                    >
                        Save policy
                    </Button>
                    {dirty ? (
                        <Button
                            variant="quiet"
                            onClick={() => {
                                setEnabled(null)
                                setFactor(null)
                                setRoles(null)
                                setProjects(null)
                            }}
                        >
                            Reset
                        </Button>
                    ) : null}
                    {data === undefined ? null : (
                        <span className="text-muted-foreground text-sm">
                            {`Applies from the next catalogue refresh. Updated ${data.updatedAt === null ? 'never' : new Date(data.updatedAt).toLocaleString()}.`}
                        </span>
                    )}
                </div>
                {update.error ? (
                    <InlineAlert tone="danger" title="Could not save">
                        {update.error instanceof Error
                            ? update.error.message
                            : 'The identity service refused the write.'}
                    </InlineAlert>
                ) : null}
            </div>
        </Panel>
    )
}
