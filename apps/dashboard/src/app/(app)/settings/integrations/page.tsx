'use client'

import { redirect } from 'next/navigation'

import { SettingsIntegrationsGit } from '@/routes'

/**
 * The Integrations landing is the consolidated git-connections surface now.
 *
 * Legacy provider routes (`apps/[id]`, GitHub callbacks) stay addressable for
 * existing links, while the landing sends every operator to the single unified
 * connection list.
 */
export default function GitProvidersPage() {
    redirect(SettingsIntegrationsGit())
}
