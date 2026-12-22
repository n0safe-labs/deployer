/**
 * Visible copy for the status-page custom domains panel (H10 feature 4).
 * Kept in a `.ts` module so the TSX component contains no unlisted literals.
 */
export const statusDomainsCopy = {
    panelTitle: 'Custom domains',
    panelDescription:
        'Serve the public status page on your own hostname. Ownership is verified against a real DNS TXT or CNAME challenge; TLS certificates store public metadata only, never a private key or PEM body.',
    readWhat: 'custom domains',
    loading: 'Loading custom domains…',
    emptyTitle: 'No custom domains yet',
    emptyBody:
        'Add a hostname, publish the DNS challenge at your DNS provider, then run verification. A domain must be verified before a certificate can be requested or installed.',
    rootMissingTitle: 'No root group selected',
    rootMissingBody:
        'Open a project tree with a root group before managing status-page custom domains.',
    addTitle: 'Add a custom domain',
    addDescription:
        'Hostnames are normalized to lowercase ASCII/punycode and must be globally unique across status pages and organizations.',
    hostnameLabel: 'Hostname',
    hostnameHint:
        'Bare DNS hostname only: no scheme, port, path, wildcard or IP literal. IDN names are converted to punycode.',
    hostnamePlaceholder: 'status.example.com',
    challengeTypeLabel: 'Verification challenge',
    challengeTypes: {
        txt: 'TXT record',
        cname: 'CNAME record',
    },
    addButton: 'Add domain',
    addingButton: 'Adding…',
    actionFailedTitle: 'Request failed',
    unknownError: 'The request was refused without a message.',
    removeButton: 'Remove domain',
    removeConfirm:
        'Remove this custom domain and its verification history? Certificate metadata and verification attempts for this domain are deleted; the platform audit trail keeps the removal event.',
    verifyButton: 'Verify DNS',
    verifyingButton: 'Verifying…',
    requestCertificateButton: 'Request certificate',
    requestingCertificateButton: 'Requesting…',
    installToggleButton: 'Install certificate manually',
    installHideButton: 'Hide manual install',
    installDescription:
        'Paste a public PEM certificate chain. The server parses the leaf certificate with X509Certificate, checks the hostname SAN and validity, and stores public metadata only. Private keys and PEM bodies are never stored.',
    pemLabel: 'Public certificate chain (PEM)',
    pemHint: 'Public CERTIFICATE blocks only; private key blocks are rejected.',
    pemPlaceholder: '-----BEGIN CERTIFICATE-----\n…\n-----END CERTIFICATE-----',
    installSubmit: 'Install certificate',
    installing: 'Installing…',
    domainFacts: {
        challengeType: 'Challenge type',
        challengeName: 'Challenge name',
        challengeValue: 'Challenge value',
        verification: 'Ownership',
        tls: 'TLS certificate',
        renewal: 'Renewal status',
        expires: 'Expires',
        issuedAt: 'Issued at',
        requestedAt: 'Requested at',
        verificationError: 'Verification error',
        tlsError: 'TLS error',
        copyChallengeName: 'challenge name',
        copyChallengeValue: 'challenge value',
    },
    verificationStatus: {
        pending: 'Pending verification',
        verified: 'Verified',
        failed: 'Verification failed',
    },
    tlsStatus: {
        not_requested: 'Not requested',
        requested: 'Requested',
        pending: 'Issuance pending',
        issued: 'Issued',
        expiring: 'Expiring soon',
        expired: 'Expired',
        failed: 'Issuance failed',
    },
    renewalStatus: {
        not_applicable: 'Not applicable',
        valid: 'Valid',
        expiring: 'Renewal due soon',
        expired: 'Expired',
    },
    attemptOutcome: {
        verified: 'Verified',
        mismatch: 'Record mismatch',
        record_missing: 'Record missing',
        dns_unavailable: 'DNS unavailable',
    },
    never: 'Never',
    noCertificate: 'No certificate issued or installed yet.',
    challengeInstructions: {
        txt: (name: string, token: string): string =>
            `Create a TXT record named ${name} with value ${token}, then verify.`,
        cname: (name: string, token: string): string =>
            `Create a CNAME record named ${name} pointing to ${token}, then verify.`,
    },
    privateKeyRejected:
        'Private keys are not accepted. Paste only the public certificate chain.',
    pemRequired: 'Paste the public certificate chain PEM.',
    pemTooLarge: (max: number): string =>
        `The certificate chain exceeds the ${String(max)} byte limit.`,
    expiryNever: 'Not issued',
    expiryExpired: 'Expired',
    expiryExpiring: 'Expires soon',
    expiryValid: 'Valid',
} as const
