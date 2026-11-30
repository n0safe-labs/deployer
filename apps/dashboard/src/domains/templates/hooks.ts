'use client'

import { useMemo } from 'react'

import { useStore } from '@/mocks/store'
import { useMockQuery } from '@/mocks/use-mock'

import {
    checkCompatibility,
    dismissInstall,
    findTemplate,
    installStore,
    startInstall,
    TEMPLATES,
    type InstallEnvironment,
    type PlanItem,
    type TemplateEntry,
} from './mock-data'

/**
 * Template hooks. Same shape as real query hooks (`data`, `isPending`, `isError`, `refetch`).
 * The BFF template module exists (`@deployer/bff-contracts`, served by the project tier) but is
 * not in the dashboard's app contract; once it is, swap each body for the `templates.*` procedures.
 */

export function useTemplates() {
    return useMockQuery(['templates'], () => TEMPLATES)
}

export function useTemplate(templateId: string) {
    const query = useMockQuery(['templates', templateId], () => findTemplate(templateId) ?? null)
    return {
        data: query.data ?? undefined,
        isPending: query.isPending,
        /** Loaded, and no such template. */
        notFound: query.data === null,
        refetch: query.refetch,
    }
}

export function useTemplateCompatibility(
    template: TemplateEntry | undefined,
    environment: InstallEnvironment
) {
    return useMemo(
        () => (template ? checkCompatibility(template, environment) : undefined),
        [template, environment]
    )
}

/** The install in flight (or just finished), shared across the page and the sheet. */
export function useInstallRun() {
    const run = useStore(installStore)
    return {
        run,
        start: (input: {
            template: TemplateEntry
            projectId: string
            projectName: string
            environment: InstallEnvironment
            plan: PlanItem[]
            values?: Record<string, string>
        }) => startInstall(input),
        dismiss: dismissInstall,
    }
}
