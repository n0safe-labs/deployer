'use client'

import { useState } from 'react'

import {
    Button,
    Field,
    InlineAlert,
    Panel,
    Select,
    SkeletonRows,
    StatusMark,
    Switch,
    TextInput,
} from '@deployer/ui/dashboard'

import { useActiveOrganization } from '@/domains/organizations/hooks'
import {
    effectiveMfaPolicySummary,
    ORGANIZATION_MFA_POLICY_COPY,
    ORGANIZATION_MFA_POLICY_FACTOR_OPTIONS,
    organizationMfaPolicyFormFromView,
    organizationMfaPolicyUpdateFromForm,
    organizationMfaPolicyUpdatedText,
    platformFloorWarning,
    type MfaPolicyFactorValue,
} from '@/domains/identity-sso/models/mfa-policy-model'
import {
    useClearOrganizationMfaPolicy,
    useOrganizationMfaPolicy,
    useUpdateOrganizationMfaPolicy,
} from '@/domains/identity-sso/hooks'

/**
 * Per-organization sign-in factor policy (`AUTH-064`, H06).
 *
 * The platform policy is a floor the server refuses to weaken; this panel shows
 * the platform floor warning, the honest merged effective policy and the
 * organization override (or the inherited default when no row exists).
 */
export function OrganizationMfaPolicyPanel() {
    const { active, query } = useActiveOrganization()

    if (active !== null) {
        return (
            <OrganizationMfaPolicyEditor
                key={active.id}
                organizationId={active.id}
            />
        )
    }

    return (
        <Panel
            title={ORGANIZATION_MFA_POLICY_COPY.panelTitle}
            description={ORGANIZATION_MFA_POLICY_COPY.panelDescription}
            padded
        >
            {query.isPending ? (
                <SkeletonRows rows={2} />
            ) : (
                <p className="text-muted-foreground text-sm">
                    {ORGANIZATION_MFA_POLICY_COPY.noActiveOrganization}
                </p>
            )}
        </Panel>
    )
}

function OrganizationMfaPolicyEditor({
    organizationId,
}: {
    readonly organizationId: string
}) {
    const query = useOrganizationMfaPolicy(organizationId)
    const update = useUpdateOrganizationMfaPolicy(organizationId)
    const clear = useClearOrganizationMfaPolicy(organizationId)
    const data = query.data

    const [enabledOverride, setEnabledOverride] = useState<boolean | null>(null)
    const [factorOverride, setFactorOverride] =
        useState<MfaPolicyFactorValue | null>(null)
    const [rolesOverride, setRolesOverride] = useState<string | null>(null)
    const [projectsOverride, setProjectsOverride] = useState<string | null>(
        null
    )

    const base = organizationMfaPolicyFormFromView(data)
    const form = {
        enabled: enabledOverride ?? base.enabled,
        factor: factorOverride ?? base.factor,
        roles: rolesOverride ?? base.roles,
        projects: projectsOverride ?? base.projects,
    }
    const dirty =
        enabledOverride !== null ||
        factorOverride !== null ||
        rolesOverride !== null ||
        projectsOverride !== null

    const reset = () => {
        setEnabledOverride(null)
        setFactorOverride(null)
        setRolesOverride(null)
        setProjectsOverride(null)
    }

    const save = () => {
        update.mutate(organizationMfaPolicyUpdateFromForm(form), {
            onSuccess: reset,
        })
    }

    const clearOverride = () => {
        clear.mutate(undefined, { onSuccess: reset })
    }

    const warning = platformFloorWarning(data)
    const effectiveSummary = effectiveMfaPolicySummary(data)
    const writeError = update.error ?? clear.error

    return (
        <Panel
            title={ORGANIZATION_MFA_POLICY_COPY.panelTitle}
            description={ORGANIZATION_MFA_POLICY_COPY.panelDescription}
            padded
        >
            <div className="space-y-4">
                {query.isError && data === undefined ? (
                    <InlineAlert
                        tone="danger"
                        title={ORGANIZATION_MFA_POLICY_COPY.readRefused}
                    >
                        {query.error instanceof Error
                            ? query.error.message
                            : ORGANIZATION_MFA_POLICY_COPY.readRefused}
                    </InlineAlert>
                ) : query.isPending && data === undefined ? (
                    <SkeletonRows rows={4} />
                ) : (
                    <>
                        {warning === null ? null : (
                            <InlineAlert
                                tone="warn"
                                title={
                                    ORGANIZATION_MFA_POLICY_COPY.platformFloorTitle
                                }
                            >
                                {warning}
                            </InlineAlert>
                        )}
                        <div className="flex flex-wrap items-center gap-4">
                            <StatusMark
                                tone={
                                    data?.organization?.enabled === true
                                        ? 'live'
                                        : 'idle'
                                }
                                word={
                                    data?.organization == null
                                        ? ORGANIZATION_MFA_POLICY_COPY.overrideOff
                                        : ORGANIZATION_MFA_POLICY_COPY.overrideOn
                                }
                            />
                            <StatusMark
                                tone={
                                    data?.effective.enabled === true
                                        ? 'live'
                                        : 'idle'
                                }
                                word={
                                    data?.effective.enabled === true
                                        ? ORGANIZATION_MFA_POLICY_COPY.statusEnforced
                                        : ORGANIZATION_MFA_POLICY_COPY.statusOff
                                }
                            />
                        </div>
                        <div className="rounded-md border p-3 text-sm">
                            <p className="font-medium">
                                {ORGANIZATION_MFA_POLICY_COPY.effectiveLabel}
                            </p>
                            <p className="text-muted-foreground">
                                {effectiveSummary}
                            </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-6">
                            <Switch
                                checked={form.enabled}
                                onCheckedChange={(value) => {
                                    setEnabledOverride(value)
                                }}
                                label={
                                    ORGANIZATION_MFA_POLICY_COPY.requireSecondFactor
                                }
                            />
                        </div>
                        <div className="grid gap-3 sm:grid-cols-2">
                            <Field
                                label={ORGANIZATION_MFA_POLICY_COPY.factorLabel}
                                hint={ORGANIZATION_MFA_POLICY_COPY.factorHint}
                            >
                                <Select
                                    value={form.factor}
                                    onValueChange={(value) => {
                                        setFactorOverride(
                                            value as MfaPolicyFactorValue
                                        )
                                    }}
                                    options={
                                        ORGANIZATION_MFA_POLICY_FACTOR_OPTIONS
                                    }
                                />
                            </Field>
                            <Field
                                label={ORGANIZATION_MFA_POLICY_COPY.rolesLabel}
                                hint={ORGANIZATION_MFA_POLICY_COPY.rolesHint}
                            >
                                <TextInput
                                    value={form.roles}
                                    onChange={(event) => {
                                        setRolesOverride(event.target.value)
                                    }}
                                    placeholder={
                                        ORGANIZATION_MFA_POLICY_COPY.rolesPlaceholder
                                    }
                                />
                            </Field>
                            <Field
                                label={
                                    ORGANIZATION_MFA_POLICY_COPY.projectsLabel
                                }
                                hint={ORGANIZATION_MFA_POLICY_COPY.projectsHint}
                            >
                                <TextInput
                                    value={form.projects}
                                    onChange={(event) => {
                                        setProjectsOverride(event.target.value)
                                    }}
                                    placeholder={
                                        ORGANIZATION_MFA_POLICY_COPY.projectsPlaceholder
                                    }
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
                                {ORGANIZATION_MFA_POLICY_COPY.save}
                            </Button>
                            <Button
                                variant="secondary"
                                loading={clear.isPending}
                                disabled={
                                    data?.organization == null ||
                                    update.isPending ||
                                    query.isPending
                                }
                                onClick={clearOverride}
                            >
                                {ORGANIZATION_MFA_POLICY_COPY.clear}
                            </Button>
                            {dirty ? (
                                <Button variant="quiet" onClick={reset}>
                                    {ORGANIZATION_MFA_POLICY_COPY.reset}
                                </Button>
                            ) : null}
                        </div>
                        {data === undefined ? null : (
                            <p className="text-muted-foreground text-sm">
                                {organizationMfaPolicyUpdatedText(data)}
                            </p>
                        )}
                        {writeError ? (
                            <InlineAlert
                                tone="danger"
                                title={ORGANIZATION_MFA_POLICY_COPY.saveRefused}
                            >
                                {writeError instanceof Error
                                    ? writeError.message
                                    : ORGANIZATION_MFA_POLICY_COPY.writeRefused}
                            </InlineAlert>
                        ) : null}
                    </>
                )}
            </div>
        </Panel>
    )
}
