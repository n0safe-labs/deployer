'use client'

import { useState } from 'react'

import type { SecretRotationPolicy } from '@deployer/bff-contracts/modules/secret-rotation/secret-rotation'
import { InlineAlert, PageFrame, PageHeader } from '@deployer/ui/dashboard'

import { useCan } from '@/domains/access/hooks/use-can'
import { SecretRotationHealthPanel } from '@/domains/secret-rotation/components/health-panel'
import { SecretRotationPoliciesSection } from '@/domains/secret-rotation/components/policies-section'
import { SecretRotationPolicyDetail } from '@/domains/secret-rotation/components/policy-detail'
import { SecretRotationPolicyFormSheet } from '@/domains/secret-rotation/components/policy-form-sheet'
import { copy } from '@/domains/secret-rotation/copy'

type PolicySheet =
    | { readonly kind: 'create' }
    | { readonly kind: 'edit'; readonly policy: SecretRotationPolicy }
    | null

/**
 * `/security/secret-rotation`: scheduler health, the filtered policy list, a
 * selected policy's leases/run ledger and the create/edit sheet.
 *
 * Every read is explicit and refreshable; no query polls. Permission hints come
 * from `settings:manage`, while the server remains the authority for every read,
 * write and reveal.
 */
export function SecretRotationScreen() {
    const canManage = useCan('settings:manage')
    const [selectedPolicyId, setSelectedPolicyId] = useState<string | null>(
        null
    )
    const [sheet, setSheet] = useState<PolicySheet>(null)

    return (
        <PageFrame>
            <PageHeader
                title={copy.page.title}
                description={copy.page.description}
            />

            {canManage ? null : (
                <InlineAlert tone="info" title={copy.page.readOnlyTitle}>
                    {copy.page.readOnlyHint}
                </InlineAlert>
            )}

            <SecretRotationHealthPanel />

            <SecretRotationPoliciesSection
                canManage={canManage}
                onCreatePolicy={() => {
                    setSheet({ kind: 'create' })
                }}
                onEditPolicy={(policy) => {
                    setSheet({ kind: 'edit', policy })
                }}
                onSelectPolicy={setSelectedPolicyId}
            />

            {selectedPolicyId === null ? null : (
                <SecretRotationPolicyDetail
                    key={selectedPolicyId}
                    policyId={selectedPolicyId}
                    canManage={canManage}
                    onClose={() => {
                        setSelectedPolicyId(null)
                    }}
                    onEdit={(policy) => {
                        setSheet({ kind: 'edit', policy })
                    }}
                />
            )}

            {sheet === null ? null : (
                <SecretRotationPolicyFormSheet
                    key={
                        sheet.kind === 'create'
                            ? 'create'
                            : `${sheet.policy.id}:${String(sheet.policy.rowVersion)}`
                    }
                    mode={sheet.kind}
                    policy={sheet.kind === 'edit' ? sheet.policy : undefined}
                    onClose={() => {
                        setSheet(null)
                    }}
                />
            )}
        </PageFrame>
    )
}
