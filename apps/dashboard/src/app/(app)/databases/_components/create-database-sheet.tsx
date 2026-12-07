'use client'

import { MANAGED_DATABASE_DEFAULTS } from '@deployer/contracts-entities'
import type { ManagedDatabase } from '@deployer/contracts-entities'
import {
    Button,
    errorMessage,
    Field,
    FormSheet,
    InlineAlert,
    rules,
    Select,
    TextInput,
    useFormState,
} from '@deployer/ui/dashboard'

import {
    useCreateManagedDatabase,
    useDatabaseProjectChoices,
} from '@/domains/databases/hooks'
import { DATABASE_ENGINE_OPTIONS } from '@/domains/databases/model'
import { AppLink } from '@/lib/app-link'

const NO_PROJECT = ''

/**
 * Create a managed database.
 *
 * The picker chooses a real project. The sheet creates the project service row the runtime
 * links the database to, then calls the runtime's `create`; that call provisions the swarm
 * service and the persistent volume. The connection string is never shown here: it has its
 * own one-shot reveal on the detail page.
 */
export function CreateDatabaseSheet({
    open,
    onOpenChange,
    onCreated,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
    onCreated: (database: ManagedDatabase) => void
}) {
    const choices = useDatabaseProjectChoices()
    const form = useFormState({
        initial: {
            projectId: NO_PROJECT,
            name: '',
            engine: 'postgres' as const,
            image: '',
            databaseName: '',
            username: '',
            publicPortTimeoutSeconds: '',
        },
        rules: {
            projectId: [
                rules.required('Choose the project this database lives in'),
            ],
            name: [
                rules.required('Enter a database name'),
                rules.slug(
                    'Use lowercase letters, digits and dashes, up to 63 characters'
                ),
            ],
            image: [rules.imageRef()],
            publicPortTimeoutSeconds: [
                rules.intBetween(
                    60,
                    86_400,
                    'Use a whole number from 60 to 86400 seconds'
                ),
            ],
        },
    })
    const create = useCreateManagedDatabase((database) => {
        onCreated(database)
    })
    const selected = choices.options.find(
        (option) => option.value === form.values.projectId
    )
    const defaults = MANAGED_DATABASE_DEFAULTS[form.values.engine]
    const noProjects =
        !choices.loading && !choices.failed && choices.options.length === 0

    function close(): void {
        form.reset()
        onOpenChange(false)
    }

    return (
        <FormSheet
            open={open}
            onOpenChange={(next) => {
                if (!next) close()
            }}
            title="New managed database"
            description="Run Postgres, MySQL, MariaDB, MongoDB or Redis beside your services. The database is a real Swarm service backed by a persistent volume, not an in-browser draft."
            submitLabel="Create database"
            pending={create.pending}
            submitDisabled={
                noProjects ||
                choices.failed ||
                (selected !== undefined &&
                    (selected.groupId === null || selected.archived))
            }
            error={create.error ? errorMessage(create.error) : undefined}
            onSubmit={form.submit((values) => {
                const groupId = selected?.groupId
                if (!groupId) return
                const image = values.image.trim()
                const databaseName = values.databaseName.trim()
                const username = values.username.trim()
                const timeout = values.publicPortTimeoutSeconds.trim()
                create.mutate({
                    projectId: values.projectId,
                    groupId,
                    name: values.name.trim(),
                    engine: values.engine,
                    ...(image === '' ? {} : { image }),
                    ...(databaseName === '' ? {} : { databaseName }),
                    ...(username === '' ? {} : { username }),
                    ...(timeout === ''
                        ? {}
                        : { publicPortTimeoutSeconds: Number(timeout) }),
                })
            })}
        >
            <InlineAlert
                tone="info"
                title="This provisions real infrastructure"
            >
                The runtime creates a one-replica Swarm service and a named
                volume that holds the data. Deleting the database removes the
                service but keeps the volume. The database is also listed as a
                service in the chosen project. The connection string, including
                the generated password, is returned only by the reveal on its
                detail page; it is never stored on this sheet.
            </InlineAlert>

            {choices.failed ? (
                <InlineAlert tone="danger" title="Could not read the projects">
                    {errorMessage(choices.error)} Open the groups page to check
                    that the tree and the projects API are reachable.
                </InlineAlert>
            ) : null}

            {noProjects ? (
                <InlineAlert tone="warn" title="No project to place it in">
                    A managed database needs a project. Create a project first,
                    then come back to this sheet.
                </InlineAlert>
            ) : null}

            <Field
                label="Project"
                hint="The database is listed under this project."
                error={form.error('projectId')}
                required
            >
                <Select
                    value={form.values.projectId}
                    onValueChange={(value) => {
                        form.set('projectId', value)
                    }}
                    placeholder={
                        choices.loading
                            ? 'Reading projects…'
                            : 'Choose a project'
                    }
                    disabled={choices.loading || noProjects}
                    options={choices.options.map((option) => ({
                        value: option.value,
                        label: option.label,
                        description:
                            option.groupId === null
                                ? 'No group found for this project'
                                : option.archived
                                  ? 'Archived; create a project to use instead'
                                  : undefined,
                        disabled: option.groupId === null || option.archived,
                    }))}
                />
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
                <Field
                    label="Name"
                    hint="Becomes the database's host: db-<project>-<name>."
                    error={form.error('name')}
                    required
                >
                    <TextInput
                        {...form.bind('name')}
                        autoComplete="off"
                        placeholder="orders"
                    />
                </Field>
                <Field
                    label="Engine"
                    hint={`Defaults to ${defaults.image} on port ${String(defaults.port)}.`}
                >
                    <Select
                        value={form.values.engine}
                        onValueChange={(value) => {
                            form.set(
                                'engine',
                                value as typeof form.values.engine
                            )
                        }}
                        options={DATABASE_ENGINE_OPTIONS.map((engine) => ({
                            value: engine.value,
                            label: engine.label,
                            description: `${engine.image} · port ${String(engine.port)}`,
                        }))}
                    />
                </Field>
            </div>

            <Field
                label="Image"
                hint={`Optional. Leave empty for ${defaults.image}.`}
                error={form.error('image')}
                optional
            >
                <TextInput
                    {...form.bind('image')}
                    mono
                    autoComplete="off"
                    placeholder={defaults.image}
                />
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
                <Field
                    label="Database name"
                    hint={`Optional. The runtime defaults to ${defaults.databaseName}.`}
                    optional
                >
                    <TextInput
                        {...form.bind('databaseName')}
                        mono
                        autoComplete="off"
                        placeholder={defaults.databaseName}
                    />
                </Field>
                <Field
                    label="Username"
                    hint={`Optional. The runtime defaults to ${defaults.username}.`}
                    optional
                >
                    <TextInput
                        {...form.bind('username')}
                        mono
                        autoComplete="off"
                        placeholder={defaults.username}
                    />
                </Field>
            </div>

            <Field
                label="Public port timeout"
                hint="Optional. The runtime accepts a publish window of 60–86400 seconds; this build does not publish the port yet, so the database stays internal. The password is still required for internal access."
                error={form.error('publicPortTimeoutSeconds')}
                optional
            >
                <TextInput
                    {...form.bind('publicPortTimeoutSeconds')}
                    type="number"
                    inputMode="numeric"
                    min={60}
                    max={86_400}
                    placeholder="Leave empty for internal only"
                />
            </Field>

            {selected !== undefined &&
            (selected.groupId === null || selected.archived) ? (
                <InlineAlert
                    tone="warn"
                    title={
                        selected.archived
                            ? 'This project is archived'
                            : 'This project has no group'
                    }
                >
                    {selected.archived
                        ? 'Archived projects cannot take new services. Choose another project.'
                        : 'The groups tree did not report a group for this project, so the service row cannot be created. Reload the projects and try again.'}
                </InlineAlert>
            ) : null}

            {noProjects ? (
                <Button asChild variant="secondary">
                    <AppLink href="/groups">Open groups</AppLink>
                </Button>
            ) : null}
        </FormSheet>
    )
}
