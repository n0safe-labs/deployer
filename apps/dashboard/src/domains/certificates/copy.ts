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
} as const
