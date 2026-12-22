/**
 * Copy for the certificates screen's management flows.
 *
 * Kept in a `.ts` module so every user-facing string can be migrated to the
 * message catalogs without touching the `.tsx` screens.
 */
export const copy = {
    common: {
        placeholder: '—',
        none: 'Not set',
        selectPlaceholder: 'Choose one',
        tryAgain: 'Try again',
    },
    reads: {
        deniedTitle: 'Not available to your role',
        deniedMessage: (what: string): string =>
            `Your role cannot read ${what}. Ask someone who administers the platform if you need it.`,
        managedWhat: 'managed certificates',
        assignmentsWhat: 'certificate assignments',
        settingsWhat: 'TLS and ACME settings',
        attemptsWhat: 'certificate renewal history',
        staleTitle: 'This list may be out of date',
        staleMessage:
            'The last refresh failed, so you are seeing what was read before.',
    },
    managed: {
        title: 'Managed certificates',
        caption: 'Managed certificate versions',
        description:
            'Uploaded and ACME-issued certificate versions, including superseded and revoked history.',
        count: (count: number): string =>
            `${String(count)} ${count === 1 ? 'version' : 'versions'}`,
        uploadButton: 'Upload certificate',
        assignButton: 'Assign certificate',
        emptyTitle: 'No managed certificates',
        emptyHint:
            'Upload a certificate or issue one through ACME to assign it to a hostname.',
        columns: {
            host: 'Host',
            domains: 'Domains',
            version: 'Version',
            source: 'Source',
            status: 'Status',
            issuer: 'Issuer',
            expiry: 'Expires',
            fingerprint: 'Fingerprint',
        },
        status: {
            active: 'Active',
            superseded: 'Superseded',
            revoked: 'Revoked',
        },
        source: {
            uploaded: 'Uploaded',
            acme: 'ACME',
        },
        actions: {
            rotate: 'Rotate certificate',
            assign: 'Assign hostname',
            revoke: 'Revoke certificate',
        },
        rowActionsLabel: (host: string): string => `Actions for ${host}`,
        version: (version: number): string => `v${String(version)}`,
        expiry: {
            unknown: 'Not reported',
            expired: 'Expired',
            lessThanDay: 'Less than a day left',
            daysLeft: (days: number): string =>
                `${String(days)} ${days === 1 ? 'day' : 'days'} left`,
        },
        upload: {
            title: 'Upload certificate',
            rotateTitle: 'Rotate certificate',
            description:
                'Paste the PEM certificate chain and private key. The key is sealed at rest and never shown again.',
            rotateDescription: (host: string, nextVersion: number): string =>
                `Uploading for ${host} creates version ${String(nextVersion)} and supersedes the current active version.`,
            rotationNotice: (host: string, nextVersion: number): string =>
                `${host} already has a certificate. Saving creates version ${String(nextVersion)}.`,
            submit: 'Upload certificate',
            rotateSubmit: 'Rotate certificate',
            fields: {
                host: {
                    label: 'Host',
                    hint: 'Hostname the certificate covers, for example api.example.com.',
                },
                chain: {
                    label: 'Certificate chain PEM',
                    hint: 'Leaf certificate first, followed by intermediates; PEM blocks only.',
                },
                key: {
                    label: 'Private key PEM',
                    hint: 'Sealed at rest and never shown again.',
                },
                assignHostname: {
                    label: 'Assign hostname',
                    hint: 'Optional hostname to assign this certificate to immediately.',
                },
            },
            placeholders: {
                host: 'api.example.com',
                chain: '-----BEGIN CERTIFICATE-----',
                key: '-----BEGIN PRIVATE KEY-----',
                assignHostname: 'www.example.com',
            },
        },
        assign: {
            title: 'Assign certificate',
            description: 'Bind an active certificate version to a hostname.',
            submit: 'Assign certificate',
            noActive:
                'No active certificate is available to assign. Upload or rotate one first.',
            fields: {
                certificate: {
                    label: 'Certificate',
                    hint: 'Only active certificate versions can be assigned.',
                },
                hostname: {
                    label: 'Hostname',
                    hint: 'The certificate must cover this hostname.',
                },
            },
            placeholders: {
                certificate: 'Choose a certificate',
                hostname: 'www.example.com',
            },
            certificateOption: (host: string, version: number): string =>
                `${host} · v${String(version)}`,
        },
        revoke: {
            title: (host: string): string => `Revoke certificate for ${host}`,
            description:
                'The certificate becomes revoked and its assignments are removed. This cannot be undone.',
            submit: 'Revoke certificate',
            reasonLabel: 'Reason',
            reasonHint: 'Recorded with the revoked certificate.',
            reasonPlaceholder: 'Why the certificate is being revoked',
        },
    },
    assignments: {
        title: 'Certificate assignments',
        caption: 'Certificate hostname assignments',
        description: 'The certificate version each hostname serves.',
        count: (count: number): string =>
            `${String(count)} ${count === 1 ? 'assignment' : 'assignments'}`,
        assignButton: 'Assign certificate',
        emptyTitle: 'No certificate assignments',
        emptyHint:
            'Assign an active certificate to a hostname so Traefik serves it.',
        columns: {
            hostname: 'Hostname',
            certificate: 'Certificate',
            version: 'Version',
            assignedBy: 'Assigned by',
            assignedAt: 'Assigned at',
        },
        certificateMissing: 'Not in managed list',
        certificateUnavailable: 'Certificate details unavailable',
        certificateLabel: 'certificate id',
        rowActionsLabel: (hostname: string): string =>
            `Actions for ${hostname}`,
        revokeAction: 'Revoke certificate',
    },
    settings: {
        title: 'TLS and ACME settings',
        description:
            'The TLS policy and ACME account settings applied to the ingress.',
        editButton: 'Edit settings',
        appliedTitle: 'Saved TLS settings',
        appliedWritten: (count: number): string =>
            `Wrote ${String(count)} certificate ${count === 1 ? 'file' : 'files'} to the Traefik shared volume.`,
        appliedNoFiles: (detail: string | null): string =>
            detail === null || detail === ''
                ? 'No certificate files were written; the policy applies to the served configuration.'
                : `No certificate files were written: ${detail}`,
        labels: {
            acmeEmail: 'ACME email',
            acmeCa: 'Certificate authority',
            caDirectoryUrl: 'CA directory URL',
            challenge: 'Challenge',
            dnsProvider: 'DNS provider',
            autoRenew: 'Auto-renew',
            renewBeforeDays: 'Renew before',
            minVersion: 'Minimum TLS version',
            cipherSuites: 'Cipher suites',
            hsts: 'HSTS',
            hstsMaxAge: 'HSTS max age',
            hstsIncludeSubdomains: 'HSTS include subdomains',
            hstsPreload: 'HSTS preload',
            httpsRedirect: 'HTTPS redirect',
            updatedAt: 'Updated',
            updatedBy: 'Updated by',
            acmeAccountUrl: 'ACME account URL',
        },
        values: {
            on: 'On',
            off: 'Off',
            days: (days: number): string =>
                `${String(days)} ${days === 1 ? 'day' : 'days'}`,
            seconds: (seconds: number): string => `${String(seconds)} seconds`,
            cipherSuitesCount: (count: number): string =>
                count === 0 ? 'None' : `${String(count)} configured`,
            dnsProviderNone: 'No DNS provider',
            yes: 'Yes',
            no: 'No',
        },
        caLabels: {
            letsencrypt: "Let's Encrypt",
            zerossl: 'ZeroSSL',
            custom: 'Custom',
        },
        challengeLabels: {
            'http-01': 'HTTP-01',
            'dns-01': 'DNS-01',
        },
        versionLabels: {
            '1.2': 'TLS 1.2',
            '1.3': 'TLS 1.3',
        },
        directories: {
            letsencrypt: 'https://acme-v02.api.letsencrypt.org/directory',
            zerossl: 'https://acme.zerossl.com/v2/DV90',
            custom: '',
        },
        sheet: {
            title: 'Edit TLS and ACME settings',
            description:
                'Changes apply to the next served ingress configuration. Saving replaces the loaded settings.',
            submit: 'Save settings',
            fields: {
                acmeEmail: {
                    label: 'ACME email',
                    hint: 'Contact address used for ACME registration.',
                },
                acmeCa: {
                    label: 'Certificate authority',
                    hint: 'ACME directory to order certificates from.',
                },
                caDirectoryUrl: {
                    label: 'CA directory URL',
                    hint: 'HTTPS ACME directory endpoint.',
                },
                challenge: {
                    label: 'Challenge type',
                    hint: 'HTTP-01 needs port 80; DNS-01 needs a DNS provider account.',
                },
                dnsProvider: {
                    label: 'DNS provider',
                    hint: 'Account used to write DNS-01 TXT records.',
                },
                autoRenew: {
                    label: 'Auto-renew certificates',
                    description:
                        'Renew active ACME certificates inside the lead window.',
                },
                renewBeforeDays: {
                    label: 'Renew before days',
                    hint: '1 to 90 days before expiry.',
                },
                minVersion: {
                    label: 'Minimum TLS version',
                    hint: 'Oldest TLS version Traefik accepts.',
                },
                cipherSuites: {
                    label: 'Cipher suites',
                    hint: 'One per line or comma separated; leave empty for defaults.',
                },
                hstsEnabled: {
                    label: 'HSTS',
                    description:
                        'Send Strict-Transport-Security on HTTPS responses.',
                },
                hstsMaxAgeSeconds: {
                    label: 'HSTS max age seconds',
                    hint: '0 to 63072000 seconds.',
                },
                hstsIncludeSubdomains: {
                    label: 'Include subdomains',
                    description: 'Add includeSubDomains to the HSTS header.',
                },
                hstsPreload: {
                    label: 'Preload',
                    description: 'Add preload to the HSTS header.',
                },
                httpsRedirect: {
                    label: 'HTTPS redirect',
                    description: 'Redirect plain HTTP requests to HTTPS.',
                },
            },
            placeholders: {
                acmeEmail: 'ops@example.com',
                caDirectoryUrl: 'https://acme.example.com/directory',
            },
        },
        conflictTitle: 'Settings changed meanwhile',
        conflictHint:
            'The latest settings were reloaded. Review and save again.',
    },
    checklist: {
        title: 'Reachability checklist',
        ready: 'Ready',
        notReady: 'Not ready',
        summary: (ready: boolean, ok: number, total: number): string =>
            `${ready ? 'Ready' : 'Not ready'} · ${String(ok)}/${String(total)} ok`,
        checkedAt: 'Checked',
        wildcardLabel: 'Wildcard',
        wildcardYes: 'Wildcard requested',
        wildcardNo: 'Single hostname',
        status: {
            ok: 'Ok',
            failed: 'Failed',
            notChecked: 'Not checked',
        },
        keys: {
            accountEmail: 'Account email',
            ca: 'Certificate authority',
            dnsProvider: 'DNS provider',
            challenge: 'Challenge',
            traefik: 'Traefik certificate volume',
        },
        dependency: (dependency: string): string => `Dependency: ${dependency}`,
        noChecklist: 'No checklist recorded',
    },
    issuance: {
        title: 'ACME certificate issuance',
        description:
            'Check dependencies before ordering, then issue or renew a certificate through ACME.',
        checkTitle: 'Reachability check',
        checkDescription:
            'Reads the current dependency state without starting an order.',
        issueTitle: 'Issue certificate',
        issueDescription:
            'Runs one ACME order for the domain. Refusals are recorded as attempts.',
        checkButton: 'Check reachability',
        checking: 'Checking…',
        issueButton: 'Issue certificate',
        issuing: 'Issuing…',
        checkFailedTitle: 'Reachability check failed',
        issueFailedTitle: 'Certificate issuance failed',
        issuedWord: 'Certificate issued',
        issuedDetail: (host: string, version: number): string =>
            `Version ${String(version)} is active for ${host} and ready to assign.`,
        notIssuedWord: 'Certificate not issued',
        notIssuedDetail:
            'The server returned an attempt without an issued certificate.',
        fields: {
            domain: {
                label: 'Domain',
                hint: 'Hostname to issue for, for example example.com.',
            },
            wildcard: {
                label: 'Wildcard certificate',
                description:
                    'Also request the wildcard name; needs DNS-01 and a DNS provider.',
            },
            dnsProvider: {
                label: 'DNS provider',
                hint: 'Optional; defaults to the TLS settings DNS provider.',
            },
        },
        placeholders: {
            domain: 'example.com',
        },
    },
    attempts: {
        title: 'Issuance and renewal history',
        caption: 'Certificate issuance and renewal attempts',
        description:
            'Manual and automatic ACME attempts, including refusals recorded before a dependency was touched.',
        count: (count: number): string =>
            `${String(count)} ${count === 1 ? 'attempt' : 'attempts'}`,
        emptyTitle: 'No issuance attempts',
        emptyHint:
            'Reachability checks do not create attempts; issuing a certificate records one here.',
        columns: {
            host: 'Host',
            trigger: 'Trigger',
            challenge: 'Challenge',
            ca: 'Certificate authority',
            status: 'Status',
            failureCode: 'Failure code',
            detail: 'Detail',
            startedAt: 'Started',
            finishedAt: 'Finished',
            checklist: 'Checklist',
        },
        status: {
            running: 'Running',
            succeeded: 'Succeeded',
            failed: 'Failed',
            refused: 'Refused',
        },
        trigger: {
            manual: 'Manual',
            auto: 'Automatic',
        },
        challenge: {
            'http-01': 'HTTP-01',
            'dns-01': 'DNS-01',
        },
    },
    validation: {
        hostRequired: 'Enter a hostname.',
        hostInvalid:
            'Enter a bare DNS hostname such as api.example.com, optionally starting with *.',
        chainRequired: 'Paste the certificate chain PEM.',
        chainInvalid:
            'The certificate chain must contain at least one CERTIFICATE PEM block.',
        keyRequired: 'Paste the private key PEM.',
        keyInvalid: 'Paste a PEM private key block.',
        assignHostnameInvalid:
            'Enter a hostname the certificate covers, such as www.example.com.',
        certificateRequired: 'Choose a certificate.',
        reasonRequired: 'Enter why the certificate is being revoked.',
        reasonTooLong: 'Use 500 characters or fewer.',
        emailRequired: 'Enter an ACME contact email address.',
        emailInvalid: 'Enter a valid email address.',
        caDirectoryUrlRequired: 'Enter the ACME directory URL.',
        caDirectoryUrlInvalid: 'Enter an https:// directory URL.',
        dnsProviderRequired: 'Choose a DNS provider for DNS-01.',
        renewBeforeDaysInvalid: 'Use a whole number from 1 to 90.',
        hstsMaxAgeInvalid: 'Use a whole number from 0 to 63072000.',
        domainRequired: 'Enter a domain.',
        domainInvalid: 'Enter a bare domain such as example.com.',
    },
    toasts: {
        uploadLabel: 'Upload certificate',
        uploadSuccess: (host: string, version: number): string =>
            `Certificate v${String(version)} uploaded for ${host}`,
        assignLabel: 'Assign certificate',
        assignSuccess: (hostname: string, version: number): string =>
            `Certificate v${String(version)} assigned to ${hostname}`,
        revokeLabel: 'Revoke certificate',
        revokeSuccess: (host: string, removed: number): string =>
            `Certificate for ${host} revoked; removed ${String(removed)} ${removed === 1 ? 'assignment' : 'assignments'}`,
        settingsLabel: 'Save TLS settings',
        settingsSuccess: 'TLS settings saved',
        issueLabel: 'Issue certificate',
        issueSuccess: (host: string, version: number): string =>
            `Certificate v${String(version)} issued for ${host}`,
        issueFailed: 'Certificate was not issued',
    },
    acmeHttp01: {
        title: 'ACME HTTP-01 orders',
        caption: 'ACME HTTP-01 orders',
        description:
            'Persisted HTTP-01 orders from the fleet solver: status, checkpoint, challenge, refusal guidance and the attempts ledger.',
        count: (count: number): string =>
            `${String(count)} ${count === 1 ? 'order' : 'orders'}`,
        startButton: 'Start order',
        emptyTitle: 'No ACME HTTP-01 orders',
        emptyHint:
            'Start an HTTP-01 order for a domain, or resume one after its challenge handler is available.',
        cannotManage:
            'Starting, resuming, retrying or cancelling an order needs the edge:manage capability.',
        deniedReadTitle: 'Not available to your role',
        deniedReadMessage:
            'Your role cannot read ACME HTTP-01 orders. Ask someone who administers the platform if you need it.',
        ownerNotSet: 'No owner recorded',
        columns: {
            hostname: 'Hostname',
            status: 'Status',
            checkpoint: 'Checkpoint',
            timing: 'Expiry and backoff',
            attempts: 'Attempts',
        },
        actions: {
            view: 'View details',
            resume: 'Resume order',
            retry: 'Retry order',
            cancel: 'Cancel order',
        },
        rowActionsLabel: (hostname: string): string =>
            `Actions for ${hostname}`,
        checkpointLabel: 'Checkpoint',
        ownerKinds: {
            status_page_custom_domain: 'Status page custom domain',
            custom_certificate: 'Custom certificate',
        },
        checkpoints: {
            created: 'Order created',
            account_ready: 'Account ready',
            order_created: 'CA order created',
            authorization_fetched: 'Authorizations fetched',
            challenge_ready: 'Challenge ready',
            challenge_responded: 'Challenge responded',
            authorized: 'Authorized',
            finalized: 'Finalized',
            certificate_downloaded: 'Certificate downloaded',
            completed: 'Completed',
        },
        timing: {
            expires: 'Expires',
            backoff: 'Backoff',
            nextPoll: 'Next poll',
            lastPolled: 'Last polled',
            attemptCount: 'Attempts',
            retries: 'Retries',
            rateLimitRetries: 'Rate-limit retries',
            notReported: 'Not reported',
        },
        backoff: {
            noneWord: 'No backoff reported',
            noneDetail:
                'No CA Retry-After or backoff window is persisted for this order.',
            waitingWord: 'Waiting for CA backoff',
            waitingDetail: (remaining: string): string =>
                `Retry window closes in ${remaining}. Respect the CA Retry-After before retrying.`,
            readyWord: 'Backoff passed',
            readyDetail: 'The persisted retry window has passed.',
            unreadableWord: 'Backoff unreadable',
            unreadableDetail:
                'The persisted retry window is not a valid timestamp. Check the order attempts before retrying.',
        },
        challenge: {
            title: 'Active challenge',
            states: {
                pending: 'Challenge not ready',
                ready: 'Serving challenge',
                responded: 'Awaiting validation',
                validated: 'Challenge validated',
                expired: 'Challenge expired',
                revoked: 'Challenge revoked',
                consumed: 'Challenge consumed',
            },
            details: {
                pending: 'The order has not reached the challenge step yet.',
                ready: 'Serve the key authorization at the challenge path until the CA validates it.',
                responded:
                    'The challenge response was sent; the CA is validating it against the active token.',
                validated:
                    'The CA accepted the HTTP-01 challenge and authorization; no token needs serving.',
                expired:
                    'The order or challenge token expired before validation finished. Retry to start a fresh CA order.',
                revoked:
                    'The challenge token was revoked when the order stopped. Check the refusal guidance and retry or start a new order.',
                consumed:
                    'The certificate was issued and the challenge token was consumed.',
            },
            tokenLabel: 'Token',
            tokenNotReported:
                'Not reported by the order API. The persisted challenge token stays in the fleet store.',
            pathLabel: 'Challenge path',
            pathNotReported:
                'Not available until the API reports the active challenge token.',
            expiryLabel: 'Expiry',
            expirySourceChallenge: 'Challenge expiry',
            expirySourceOrder: 'Order expiry (challenge expiry not reported)',
            expirySourceNone: 'No expiry reported',
            expiryWord: (duration: string): string => `Expires in ${duration}`,
            expiredWord: 'Expired',
            expiryUnreadable: 'Expiry unreadable',
            readyAt: 'Challenge ready at',
            respondedAt: 'Challenge responded at',
            safeNote:
                'Tokens and key authorizations are public challenge material. Never paste a private key here.',
        },
        refusal: {
            codeLabel: 'Code',
            dependencyLabel: 'Dependency',
            detailLabel: 'Detail',
            manualPathLabel: 'Manual path',
            noManualPath: 'No manual path reported. Follow the guidance above.',
        },
        certificate: {
            title: 'Certificate',
            subject: 'Subject',
            issuer: 'Issuer',
            serial: 'Serial',
            fingerprint: 'Fingerprint',
            validFrom: 'Valid from',
            validUntil: 'Valid until',
            sans: 'Subject alternative names',
            notIssued: 'No certificate has been issued for this order.',
        },
        catalog: {
            title: 'Attempts ledger',
            caption: 'Persisted attempts for this ACME HTTP-01 order',
            description:
                'Transitions, polls, retries and refusals recorded by the solver. Metadata values are never shown.',
            summary: (
                count: number,
                refusals: number,
                rateLimited: number
            ): string =>
                `${String(count)} recorded · ${String(refusals)} refusals · ${String(rateLimited)} rate limited`,
            emptyTitle: 'No attempts recorded',
            emptyHint:
                'The solver records transitions, polls, refusals and retries here.',
            deniedTitle: 'Not available to your role',
            deniedMessage:
                'Your role cannot read attempts for this order. Ask someone who administers the platform if you need it.',
            columns: {
                number: '#',
                kind: 'Kind',
                step: 'Step',
                orderStatus: 'Order status',
                refusal: 'Refusal',
                detail: 'Detail',
                occurredAt: 'Occurred at',
                actor: 'Actor',
            },
            kind: {
                attempt: 'Attempt',
                transition: 'Transition',
                refusal: 'Refusal',
                retry: 'Retry',
                rate_limited: 'Rate limited',
                poll: 'Poll',
                cancel: 'Cancel',
            },
            refusalDependency: (dependency: string): string =>
                `Dependency: ${dependency}`,
            manualPath: (path: string): string => `Manual path: ${path}`,
        },
        start: {
            title: 'Start ACME HTTP-01 order',
            description:
                'Creates a persisted HTTP-01 order. Wildcards need DNS-01; HTTP-01 works for bare and subdomain names on port 80.',
            submit: 'Start order',
            fields: {
                domains: {
                    label: 'Domains',
                    hint: 'One hostname per line or comma separated. Wildcards need DNS-01.',
                },
                hostname: {
                    label: 'Primary hostname',
                    hint: 'Optional. Defaults to the first domain.',
                },
                ownerKind: {
                    label: 'Owner kind',
                    hint: 'Optional owner this order belongs to.',
                },
                ownerId: {
                    label: 'Owner id',
                    hint: 'Optional id of the owning status page domain or custom certificate.',
                },
                contactEmail: {
                    label: 'ACME contact email',
                    hint: 'Optional contact email used when registering a new ACME account.',
                },
                directoryUrl: {
                    label: 'ACME directory URL',
                    hint: 'Optional https:// directory URL; defaults to the configured CA.',
                },
            },
            placeholders: {
                domains: 'status.example.com\nwww.example.com',
                hostname: 'status.example.com',
                ownerKind: 'No owner kind',
                ownerId: 'domain-1',
                contactEmail: 'ops@example.com',
                directoryUrl: 'https://acme.example.com/directory',
            },
        },
        cancel: {
            title: (hostname: string): string => `Cancel order for ${hostname}`,
            description:
                'Cancelling stops this order, revokes its challenge tokens and cannot be undone. Start a new or retried order when ready.',
            submit: 'Cancel order',
            reasonLabel: 'Reason',
            reasonHint: 'Optional. Recorded with the cancelled order.',
            reasonPlaceholder: 'Why the order is being cancelled',
        },
        detail: {
            title: 'HTTP-01 order',
            description:
                'Status, checkpoint, timing, active challenge, refusal guidance, certificate summary and attempts ledger.',
            close: 'Close',
            orderId: 'Order id',
            hostname: 'Hostname',
            domains: 'Domains',
            owner: 'Owner',
            account: 'Account',
            status: 'Status',
            checkpoint: 'Checkpoint',
            startedAt: 'Started',
            updatedAt: 'Updated',
            completedAt: 'Completed',
            loadErrorWhat: 'this ACME HTTP-01 order',
            attemptsLoadErrorWhat: 'attempts for this order',
            deniedTitle: 'Not available to your role',
            deniedMessage:
                'Your role cannot read this ACME HTTP-01 order. Ask someone who administers the platform if you need it.',
            staleTitle: 'This order may be out of date',
            staleMessage:
                'The last refresh failed, so you are seeing the order as it was last read.',
            resume: 'Resume order',
            retry: 'Retry order',
            cancel: 'Cancel order',
            actionFailedTitle: 'Order action failed',
        },
        validation: {
            idempotencyRequired: 'An idempotency key is required.',
            idempotencyTooLong:
                'Use 200 characters or fewer for the idempotency key.',
            domainsRequired: 'Enter at least one domain.',
            domainsTooMany: 'Use 100 domains or fewer.',
            wildcardUnsupported: (domain: string): string =>
                `Wildcard ${domain} needs DNS-01, which HTTP-01 cannot satisfy. Use DNS-01 issuance or install a certificate manually.`,
            domainInvalid: (domain: string): string =>
                `Enter a bare DNS hostname for ${domain}, such as api.example.com.`,
            hostnameWildcard:
                'The primary hostname cannot be a wildcard. Remove the *. prefix or leave it empty.',
            hostnameInvalid:
                'Enter a bare DNS hostname such as api.example.com, or leave it empty.',
            ownerIdTooLong: 'Use 200 characters or fewer for the owner id.',
            emailInvalid: 'Enter a valid ACME contact email address.',
            directoryUrlInvalid: 'Enter an https:// ACME directory URL.',
            ownerKindInvalid:
                'Choose a supported owner kind such as status page custom domain or custom certificate.',
            reasonTooLong: 'Use 500 characters or fewer.',
        },
        toasts: {
            startLabel: 'Start ACME HTTP-01 order',
            startSuccess: (hostname: string): string =>
                `HTTP-01 order started for ${hostname}`,
            resumeLabel: 'Resume ACME HTTP-01 order',
            resumeSuccess: (hostname: string): string =>
                `HTTP-01 order resumed for ${hostname}`,
            retryLabel: 'Retry ACME HTTP-01 order',
            retrySuccess: (hostname: string): string =>
                `HTTP-01 order retried for ${hostname}`,
            cancelLabel: 'Cancel ACME HTTP-01 order',
            cancelSuccess: (hostname: string): string =>
                `HTTP-01 order cancelled for ${hostname}`,
        },
    },
} as const
