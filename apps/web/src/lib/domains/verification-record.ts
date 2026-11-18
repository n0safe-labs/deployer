/** DNS ownership-check facts shared by every domain surface (WEB-056). */

export const VERIFICATION_METHOD_LABELS: Record<string, string> = {
    txt_record: 'TXT record',
    cname_record: 'CNAME record',
}

/**
 * Name of the record the operator must create. A TXT check lives under
 * `_deployer-verify.<domain>`; a CNAME method uses the shared `_deployer-verify`
 * owner name the API expects.
 */
export function verificationRecordName(domain: string, method: string): string {
    return method === 'txt_record'
        ? `_deployer-verify.${domain}`
        : '_deployer-verify'
}

export interface VerificationRecord {
    type: string
    name: string
    value: string
}

/** Record to create, or null when the API gave no token. */
export function verificationRecordFor(
    domain: string,
    method: string,
    token: string | null | undefined
): VerificationRecord | null {
    if (!token) return null
    return {
        type: method === 'txt_record' ? 'TXT' : 'CNAME',
        name: verificationRecordName(domain, method),
        value: token,
    }
}

export type SetupStepState = 'done' | 'current' | 'todo'

/** Three-step setup whose completed tick comes from the domain status alone. */
export function domainSetupSteps(status: string): {
    label: string
    state: SetupStepState
}[] {
    const verified = status === 'verified'
    return [
        {
            label: 'Create the DNS record',
            state: verified ? 'done' : 'current',
        },
        { label: 'Verify ownership', state: verified ? 'done' : 'todo' },
        { label: 'Bind it to a service', state: verified ? 'current' : 'todo' },
    ]
}
