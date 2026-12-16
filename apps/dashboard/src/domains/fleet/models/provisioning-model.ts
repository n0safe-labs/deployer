import type {
    CloudAccountValidationRecord,
    CloudProvider,
} from '@deployer/bff-contracts'

/** Operator hint for the label/tag an ownership proof must be written to at the provider. */
export function adoptionProofHint(
    provider: CloudProvider,
    proof: string
): string {
    const marker = proof.trim() === '' ? '<proof>' : proof.trim()
    return provider === 'digitalocean'
        ? `Add the tag deployer-adopt-proof:${marker} to the droplet in DigitalOcean, then adopt it with the same proof. The platform does not modify provider tags during adoption.`
        : `Add the label deployer-adopt-proof = ${marker} to the server in Hetzner Cloud, then adopt it with the same proof. The platform does not modify provider labels during adoption.`
}

export function validationOutcomeLabel(valid: boolean): string {
    return valid ? 'Valid' : 'Refused'
}

/** Aggregate the persisted timeline without inventing a result when it is empty. */
export function validationTimelineSummary(
    rows: readonly CloudAccountValidationRecord[]
): {
    total: number
    valid: number
    invalid: number
    lastCheckedAt: string | null
} {
    let valid = 0
    for (const row of rows) if (row.valid) valid += 1
    return {
        total: rows.length,
        valid,
        invalid: rows.length - valid,
        lastCheckedAt: rows[0]?.checkedAt ?? null,
    }
}
