'use client'

import type { OrganizationSummary } from '@deployer/bff-contracts/modules/organizations'
import {
    Button,
    EmptyState,
    Field,
    Panel,
    ReadError,
    SkeletonRows,
    TextInput,
    errorMessage,
    rules,
    useFormState,
} from '@deployer/ui/dashboard'

import {
    isValidOrganizationSlug,
    organizationSlugPreview,
} from '@/domains/organizations/format'
import {
    useActiveOrganization,
    useUpdateOrganization,
} from '@/domains/organizations/hooks'

import { DeleteOrganizationPanel } from '../_components/delete-organization-dialog'
import { RoleBindingsPanel } from '../_components/role-bindings-panel'
import { ServiceAccountsPanel } from './_components/service-accounts-panel'

function OrganizationDetailsForm({
    organization,
}: {
    organization: OrganizationSummary
}) {
    const update = useUpdateOrganization()
    const form = useFormState({
        initial: { name: organization.name, slug: organization.slug },
        rules: {
            name: [
                rules.required('Enter an organization name'),
                rules.maxLength(120, 'Use 120 characters or fewer'),
            ],
        },
        validate: (values) =>
            isValidOrganizationSlug(values.slug.trim())
                ? {}
                : {
                      slug: 'Use 2–64 lowercase letters, digits and -, starting with a letter or digit',
                  },
    })

    const slugPreview = organizationSlugPreview(form.values.name)

    return (
        <form
            noValidate
            onSubmit={form.submit((values) => {
                update.mutate({
                    params: { organizationId: organization.id },
                    body: {
                        name: values.name.trim(),
                        slug: values.slug.trim(),
                    },
                })
            })}
        >
            <Panel
                title="Name and address"
                description="What the switcher and the organization's screens call this tenant."
                padded
            >
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field
                        label="Name"
                        required
                        hint="Shown in the switcher and on every organization screen."
                        error={form.error('name')}
                    >
                        <TextInput
                            {...form.bind('name')}
                            autoComplete="organization"
                            maxLength={120}
                        />
                    </Field>
                    <Field
                        label="Slug"
                        required
                        hint={
                            slugPreview !== '' &&
                            slugPreview !== form.values.slug
                                ? `Lowercase letters, digits and hyphens. The name would become ${slugPreview}.`
                                : 'Lowercase letters, digits and hyphens; 2–64 characters.'
                        }
                        error={form.error('slug')}
                    >
                        <TextInput
                            {...form.bind('slug')}
                            mono
                            autoComplete="off"
                            autoCapitalize="none"
                            spellCheck={false}
                            maxLength={64}
                        />
                    </Field>
                </div>
                <div className="mt-4 flex justify-end">
                    <Button
                        type="submit"
                        variant="primary"
                        loading={update.pending}
                        disabled={!form.dirty}
                    >
                        Save organization
                    </Button>
                </div>
                {update.error ? (
                    <p className="text-fault mt-2 text-sm" role="alert">
                        {errorMessage(update.error)}
                    </p>
                ) : null}
            </Panel>
        </form>
    )
}

export default function OrganizationSettingsPage() {
    const scope = useActiveOrganization()
    const data = scope.query.data

    if (scope.query.isPending) {
        return <SkeletonRows rows={4} />
    }
    if (scope.query.isError && data === undefined) {
        return (
            <Panel>
                <ReadError
                    what="your organizations"
                    onRetry={() => void scope.query.refetch()}
                />
            </Panel>
        )
    }
    if (data === undefined) return null
    if (scope.active === null) {
        return (
            <EmptyState
                title="No organization selected"
                hint="Settings belong to the active organization. Choose or create one first."
            />
        )
    }

    if (!data.capabilities.canManage) {
        return (
            <EmptyState
                title="You cannot change this organization"
                hint="Only an owner or admin can rename it, change its slug or delete it. Ask an owner in your organization."
            />
        )
    }

    return (
        <>
            <OrganizationDetailsForm
                key={`${scope.active.id}:${scope.active.name}:${scope.active.slug}`}
                organization={scope.active}
            />
            <RoleBindingsPanel
                organizationId={scope.active.id}
                canGrantOwner={data.capabilities.canTransfer}
            />
            <ServiceAccountsPanel />
            {data.capabilities.canDelete ? (
                <DeleteOrganizationPanel organization={scope.active} />
            ) : (
                <Panel
                    title="Delete organization"
                    description="Only the organization's owner can delete it."
                    padded
                >
                    <p className="text-muted-foreground max-w-prose">
                        Deleting removes its memberships and invitations. The
                        server also refuses while the organization still owns
                        projects, services or databases.
                    </p>
                </Panel>
            )}
        </>
    )
}
