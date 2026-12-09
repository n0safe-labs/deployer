'use client'

import {
    errorMessage,
    Field,
    FormSheet,
    TextInput,
    rules,
    useFormState,
} from '@deployer/ui/dashboard'

import {
    isValidOrganizationSlug,
    organizationSlugPreview,
} from '@/domains/organizations/format'
import { useCreateOrganization } from '@/domains/organizations/hooks'

/**
 * Create an organization. The server derives the slug from the name when none is given; the
 * preview below the slug field is the exact slug the contract will receive.
 */
export function CreateOrganizationSheet({
    open,
    onClose,
}: {
    open: boolean
    onClose: () => void
}) {
    const form = useFormState({
        initial: { name: '', slug: '' },
        rules: {
            name: [
                rules.required('Enter an organization name'),
                rules.maxLength(120, 'Use 120 characters or fewer'),
            ],
        },
        validate: (values) => {
            const slug = values.slug.trim()
            return slug !== '' && !isValidOrganizationSlug(slug)
                ? {
                      slug: 'Use 2–64 lowercase letters, digits and -, starting with a letter or digit',
                  }
                : {}
        },
    })
    const create = useCreateOrganization(() => {
        form.reset()
        onClose()
    })

    const preview = organizationSlugPreview(form.values.name)
    const typedSlug = form.values.slug.trim()
    const slugHint =
        typedSlug !== ''
            ? 'Lowercase letters, digits and hyphens; 2–64 characters.'
            : preview !== ''
              ? `Leave empty to use ${preview}.`
              : 'Lowercase letters, digits and hyphens; 2–64 characters.'

    return (
        <FormSheet
            open={open}
            onOpenChange={(next) => {
                if (!next) {
                    form.reset()
                    onClose()
                }
            }}
            title="Create organization"
            description="An organization holds projects, members and invitations. You become its owner."
            submitLabel="Create organization"
            pending={create.pending}
            onSubmit={form.submit((values) => {
                const name = values.name.trim()
                const slug = values.slug.trim()
                create.mutate({
                    name,
                    ...(slug === '' ? {} : { slug }),
                })
            })}
            error={create.error ? errorMessage(create.error) : undefined}
        >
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
            <Field label="Slug" hint={slugHint} error={form.error('slug')}>
                <TextInput
                    {...form.bind('slug')}
                    mono
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    placeholder={preview || 'acme'}
                />
            </Field>
        </FormSheet>
    )
}
