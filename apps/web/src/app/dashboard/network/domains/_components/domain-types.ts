/** Shapes the Domains page reads from the API, named once. */
export interface DomainRow {
    id: string
    domain: string
    verificationStatus: string
    verificationMethod: string
    verificationToken: string
    verifiedAt: string | null
    isPrimary?: boolean
    /** Filled by the cross-project inventory; absent in the per-project response. */
    projectId?: string
    projectName?: string
    bindings?: { serviceName: string; fullUrl: string }[]
}

export interface ReachabilityResult {
    domain?: string
    resolvedIps: string[]
    httpReachable: boolean
    httpStatusCode?: number
    dnsMatch: boolean | null
    expectedIp?: string
    error?: string
}

export interface ReachabilityState {
    /** `null` means "not checked / could not decide", never "unreachable". */
    reachable: boolean | null
    loading: boolean
    /** Why a result is `null`, shown next to "Not checked". */
    unknownReason?: string
}

export type VerificationMethod = 'txt_record' | 'cname_record'

export interface CreatedDomain {
    id: string
    domain: string
    method: string
    token: string | null
    status: string
    instructions?: string
    verifiedAt?: string | Date | null
}

export {
    VERIFICATION_METHOD_LABELS as METHOD_LABELS,
    verificationRecordName,
} from '@/lib/domains/verification-record'
