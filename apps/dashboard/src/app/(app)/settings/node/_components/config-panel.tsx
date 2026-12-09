'use client'

import { useState } from 'react'

import type { SettingNodeConfig } from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    Field,
    FormSheet,
    InlineAlert,
    KeyValueList,
    Panel,
    RadioGroup,
    Textarea,
    TextInput,
    Time,
    errorMessage,
    useFormState,
} from '@deployer/ui/dashboard'

import { useTestDatabase, useUpdateNodeConfig } from '@/domains/settings/hooks'

import {
    seedConfigForm,
    toConfigInput,
    type ConfigFormValues,
} from './config-model'

function ConfigSheet({
    config,
    open,
    onOpenChange,
}: {
    config: SettingNodeConfig
    open: boolean
    onOpenChange: (open: boolean) => void
}) {
    const save = useUpdateNodeConfig()
    const form = useFormState<ConfigFormValues>({
        initial: seedConfigForm(config),
        validate: (values) => {
            const errors: Partial<Record<'databaseUrl' | 'meshUrls', string>> =
                {}
            if (values.strategy === 'remote' && values.meshUrls.trim() === '') {
                errors.meshUrls =
                    'Enter the address of the mesh to join, one per line'
            }
            const url = values.databaseUrl.trim()
            if (url !== '') {
                try {
                    new URL(url)
                } catch {
                    errors.databaseUrl =
                        'Enter a full URL, such as postgresql://user:password@host:5432/name'
                }
            }
            return errors
        },
    })

    return (
        <FormSheet
            open={open}
            onOpenChange={(next) => {
                if (!next) form.reset(seedConfigForm(config))
                onOpenChange(next)
            }}
            title="Edit node configuration"
            description="This writes the console node's configuration file. The running service keeps its current values until it restarts from the host."
            submitLabel="Save configuration"
            pending={save.pending}
            submitDisabled={!form.dirty}
            size="lg"
            onSubmit={form.submit((values) => {
                save.mutate(
                    { ...toConfigInput(values), nodeId: config.nodeId },
                    {
                        onSuccess: () => {
                            onOpenChange(false)
                        },
                    }
                )
            })}
            error={save.error ? errorMessage(save.error) : undefined}
        >
            <div className="space-y-4">
                <Field label="Strategy" group>
                    <RadioGroup
                        value={form.values.strategy}
                        onValueChange={(value) => {
                            form.set(
                                'strategy',
                                value === 'remote' ? 'remote' : 'local'
                            )
                        }}
                        options={[
                            {
                                value: 'local',
                                label: 'Local',
                                description:
                                    'This console node owns its data and starts its own mesh.',
                            },
                            {
                                value: 'remote',
                                label: 'Remote',
                                description:
                                    'This console node joins a mesh that already exists.',
                            },
                        ]}
                    />
                </Field>
                <Field
                    label="Mesh URLs"
                    hint={
                        form.values.strategy === 'remote'
                            ? 'One per line. The addresses of the mesh this console node joins and rejoins after a restart.'
                            : 'One per line. The addresses this console node uses to rejoin after a restart.'
                    }
                    error={form.error('meshUrls')}
                    required={form.values.strategy === 'remote'}
                    optional={form.values.strategy !== 'remote'}
                >
                    <Textarea {...form.bind('meshUrls')} mono rows={4} />
                </Field>
                <Field
                    label="Database URL"
                    hint="Leave blank to keep the stored URL. It is never shown here because it holds the password. Changing it requires a passkey step-up."
                    error={form.error('databaseUrl')}
                    optional
                >
                    <TextInput
                        {...form.bind('databaseUrl')}
                        type="password"
                        mono
                        autoComplete="off"
                    />
                </Field>
            </div>
        </FormSheet>
    )
}

/** Probe a database URL without saving it, so a typo never reaches the configuration file. */
function DatabaseTest({ nodeId }: { nodeId: string }) {
    const test = useTestDatabase()
    const [url, setUrl] = useState('')

    return (
        <Panel
            title="Test a database URL"
            description="Checks that this console node can reach a PostgreSQL database. Nothing is saved. A passkey step-up is required, like the save it prepares."
            padded
        >
            <form
                className="flex flex-wrap items-end gap-3"
                onSubmit={(event) => {
                    event.preventDefault()
                    if (url.trim() !== '')
                        test.mutate({ databaseUrl: url.trim(), nodeId })
                }}
            >
                <Field label="Database URL" className="min-w-64 flex-1">
                    <TextInput
                        type="password"
                        mono
                        autoComplete="off"
                        value={url}
                        onChange={(event) => {
                            setUrl(event.target.value)
                        }}
                        placeholder="postgresql://user:password@host:5432/name"
                    />
                </Field>
                <Button
                    type="submit"
                    loading={test.isPending}
                    disabled={url.trim() === ''}
                >
                    Test connection
                </Button>
            </form>
            <div className="mt-4">
                {test.isError ? (
                    <InlineAlert tone="danger" title="The test did not run">
                        {errorMessage(test.error)}
                    </InlineAlert>
                ) : test.data ? (
                    test.data.connected ? (
                        <InlineAlert title="Connection works">
                            {test.data.isNewDatabase === null
                                ? 'This console node reached the database.'
                                : test.data.isNewDatabase
                                  ? 'This console node reached an empty database, ready for a fresh setup.'
                                  : 'This console node reached a database that already holds platform data.'}
                        </InlineAlert>
                    ) : (
                        <InlineAlert tone="danger" title="Could not connect">
                            {test.data.error ?? 'The database did not answer.'}
                        </InlineAlert>
                    )
                ) : null}
            </div>
        </Panel>
    )
}

/** The configuration this console node loads on startup, and the database test beside it. */
export function ConfigPanel({ config }: { config: SettingNodeConfig }) {
    const [editing, setEditing] = useState(false)

    return (
        <>
            <Panel
                title="Configuration file"
                description="What this console node loads on startup. Saving writes the file only: restart the service from the host to apply it. Region, zone, version, roles and the two modes are reported by the running node; they are not written here."
                actions={
                    <Button
                        size="sm"
                        onClick={() => {
                            setEditing(true)
                        }}
                    >
                        Edit configuration
                    </Button>
                }
                padded
            >
                <KeyValueList
                    items={[
                        { label: 'Node id', value: config.nodeId, mono: true },
                        {
                            label: 'Strategy',
                            value: <Badge>{config.strategy}</Badge>,
                        },
                        {
                            label: 'Database URL',
                            value: config.databaseUrlMasked,
                            mono: true,
                        },
                        {
                            label: 'Mesh URLs',
                            value:
                                config.meshUrls.length === 0
                                    ? null
                                    : config.meshUrls.join(', '),
                        },
                        {
                            label: 'Configured',
                            value: config.configuredAt ? (
                                <Time
                                    value={config.configuredAt}
                                    mode="absolute"
                                />
                            ) : null,
                        },
                        {
                            label: 'Last changed',
                            value: (
                                <Time
                                    value={config.updatedAt}
                                    mode="absolute"
                                />
                            ),
                        },
                    ]}
                />
                <div className="border-border mt-5 border-t pt-4">
                    <p className="text-sm font-medium">Reported by the node</p>
                    <p className="text-muted-foreground mb-2 text-sm">
                        Read from the running process. These values are not part
                        of the configuration file and cannot be edited here.
                    </p>
                    <KeyValueList
                        empty="Not reported by the node"
                        items={[
                            { label: 'Region', value: config.region },
                            { label: 'Zone', value: config.zone },
                            { label: 'Version', value: config.version },
                            {
                                label: 'Roles',
                                value:
                                    config.roles.length === 0
                                        ? null
                                        : config.roles.join(', '),
                            },
                            {
                                label: 'Routing mode',
                                value: config.routingMode,
                            },
                            {
                                label: 'Consistency mode',
                                value: config.consistencyMode,
                            },
                            {
                                label: 'Lifecycle state',
                                value: config.lifecycleState,
                            },
                        ]}
                    />
                </div>
            </Panel>
            <ConfigSheet
                key={config.updatedAt}
                config={config}
                open={editing}
                onOpenChange={setEditing}
            />
            <DatabaseTest nodeId={config.nodeId} />
        </>
    )
}
