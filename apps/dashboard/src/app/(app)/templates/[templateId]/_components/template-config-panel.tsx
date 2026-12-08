'use client'

import type {
    TemplateConfigField,
    TemplateConfigView,
} from '@deployer/bff-contracts'
import { Badge, KeyValueList, Panel, Section } from '@deployer/ui/dashboard'

import type { ReactNode } from 'react'

function fieldBadges(field: TemplateConfigField): ReactNode {
    return (
        <>
            {field.required ? <Badge>Required</Badge> : null}
            {field.secret ? <Badge>Secret</Badge> : null}
        </>
    )
}

function fieldValue(field: TemplateConfigField): ReactNode {
    if (field.generated) {
        return (
            <span className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs">{field.key}</span>
                <span>Generated at install</span>
                {fieldBadges(field)}
            </span>
        )
    }
    if (field.editable) {
        return (
            <span className="flex flex-col gap-1">
                <span className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs">{field.key}</span>
                    <span>
                        {field.defaultValue === null ||
                        field.defaultValue === ''
                            ? 'No default, set at install'
                            : field.defaultValue}
                    </span>
                    {fieldBadges(field)}
                </span>
                {field.description ? (
                    <span className="text-muted-foreground">
                        {field.description}
                    </span>
                ) : null}
            </span>
        )
    }
    return (
        <span className="flex flex-wrap items-center gap-2">
            <span className="whitespace-pre-line">
                {field.defaultValue ?? 'Not set'}
            </span>
            <Badge>Fixed</Badge>
        </span>
    )
}

/**
 * The install config of the selected version, grouped the way the server groups
 * it. Typed settings are read-only, env defaults can be overridden at install,
 * and a generated secret is never shown — only the promise that install makes
 * one. No raw JSON or YAML view exists for a template.
 */
export function TemplateConfigPanel({
    config,
}: {
    config: TemplateConfigView
}) {
    const groups = config.groups.filter((group) => group.fields.length > 0)

    return (
        <Panel
            title="Configuration"
            description="The install form this version renders. Typed settings are fixed by the version; environment defaults can be overridden at install."
            padded
        >
            {groups.length === 0 ? (
                <p className="text-muted-foreground">
                    This kind has no environment config.
                </p>
            ) : (
                <div className="space-y-5">
                    {groups.map((group) => (
                        <Section
                            key={group.id}
                            as="h3"
                            title={group.label}
                            description={group.description ?? undefined}
                        >
                            <KeyValueList
                                items={group.fields.map((field) => ({
                                    label: field.label,
                                    value: fieldValue(field),
                                }))}
                            />
                        </Section>
                    ))}
                </div>
            )}
        </Panel>
    )
}
