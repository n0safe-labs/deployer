'use client'

import { BILLING_BUYER_TAX_ID_SETTING } from '@deployer/bff-contracts/modules/billing'
import { InlineAlert } from '@deployer/ui/dashboard'

import type { MissingTaxIdentityView } from '@/domains/usage/billing/model'

/**
 * The typed invoice-PDF refusal: the backend named the exact setting that is
 * missing (`missingSetting`), and this alert repeats it verbatim. The buyer's
 * tax id lives on the billing account (the existing account sheet at
 * `/settings/usage/billing`), so that path is linked; a seller `app_config`
 * key is server configuration, and the instruction says so instead of
 * linking to a form that cannot fill it. No PDF was generated either way.
 */
export function PdfRefusalAlert({
    refusal,
}: {
    refusal: MissingTaxIdentityView
}) {
    const isBuyerTaxId = refusal.missingSetting === BILLING_BUYER_TAX_ID_SETTING
    return (
        <InlineAlert
            tone="danger"
            title="Cannot download the invoice PDF"
            action={
                isBuyerTaxId ? (
                    <a
                        href="/settings/usage/billing"
                        className="text-primary font-medium underline-offset-2 hover:underline"
                    >
                        Open billing account
                    </a>
                ) : undefined
            }
        >
            The invoice is missing{' '}
            <span className="font-mono">{refusal.missingSetting}</span>
            {isBuyerTaxId ? (
                <>
                    . Fill in that setting on the billing account, then try the
                    download again.
                </>
            ) : (
                <>
                    . Set that key in the server configuration (app_config),
                    then try the download again.
                </>
            )}{' '}
            No PDF was generated.
        </InlineAlert>
    )
}
