/**
 * The English catalog — the source of truth for every translated string.
 *
 * Keys are flat and namespaced by surface (`nav.*`, `shell.*`, `board.*`, …); a
 * dot key is easier to grep than a nested object and keeps the translator one
 * lookup. `MessageKey` is derived from THIS object, so a key used in a component
 * cannot be invented and a key removed here breaks every call site at compile
 * time. `de.ts` is typed as `Record<MessageKey, string>`, so a missing German
 * string is a compile error too.
 *
 * This catalog is UI copy only. Data — service names, contract statuses, server
 * error sentences, dates and numbers — is never translated here.
 */
export const en = {
    // ── Navigation: daily work ──────────────────────────────────────────────
    'nav.board': 'Board',
    'nav.board.description': 'What is rolling out and what needs you',
    'nav.search': 'Search',
    'nav.search.description':
        'Find projects, services, releases, databases and more',
    'nav.groups': 'Groups',
    'nav.groups.description':
        'The tree of groups and services, from the company down',
    'nav.infrastructure': 'Infrastructure',
    'nav.infrastructure.description':
        'The map of services and what they depend on',
    'nav.shared': 'Shared services',
    'nav.shared.description': 'Services other groups consume',
    'nav.databases': 'Databases',
    'nav.databases.description':
        'Managed Postgres, MySQL, MariaDB, MongoDB and Redis',
    'nav.dr': 'Disaster recovery',
    'nav.dr.description': 'Multi-region failover execution and game-day drills',
    'nav.connectors': 'Connectors',
    'nav.connectors.description':
        'External PostgreSQL, MySQL and SQLite databases with a read-only query console',
    'nav.storage': 'Storage',
    'nav.storage.description':
        'Object-storage buckets, credentials, lifecycle and usage',
    'nav.builds': 'Builds',
    'nav.builds.description':
        'Builder runs, artifacts and the project registry',
    'nav.schedules': 'Schedules',
    'nav.schedules.description':
        'Cron jobs and one-shot tasks with pause, retries and run history',
    'nav.onCall': 'On-call',
    'nav.onCall.description':
        'Who is on call now, active overrides and recent escalations',
    'nav.templates': 'Templates',
    'nav.templates.description':
        'One-click apps and databases with validation and upgrades',
    'nav.releases': 'Deployments',
    'nav.releases.description': 'Rollouts, previews and approvals',
    'nav.edge': 'Edge',
    'nav.edge.description': 'Edge functions, deploys and CDN cache policy',
    'nav.fleet': 'Fleet',
    'nav.fleet.description': 'Nodes, containers, images and volumes',
    'nav.webhooks': 'Webhooks',
    'nav.webhooks.description': 'Signed outbound event deliveries',
    'nav.requests': 'Requests',
    'nav.requests.description':
        'Traefik access-log traffic, errors and latency',
    'nav.logs': 'Logs',
    'nav.logs.description': 'Persisted output across every service you can see',
    'nav.network': 'Network',
    'nav.network.description': 'Providers, tunnels and DNS',

    // ── Navigation: administration ──────────────────────────────────────────
    'nav.access': 'Access',
    'nav.access.description': 'People, roles, invitations and API keys',
    'nav.organizations': 'Organizations',
    'nav.organizations.description':
        'Tenants, memberships and organization invitations',
    'nav.audit': 'Audit',
    'nav.audit.description':
        'The tamper-evident log of privileged platform changes',
    'nav.metrics': 'Metrics',
    'nav.metrics.description': 'Operational counts and alert signals',
    'nav.traces': 'Traces',
    'nav.traces.description': 'Search the collector for a distributed trace',
    'nav.dashboards': 'Dashboards',
    'nav.dashboards.description': 'Saved metric views and panels',
    'nav.platformHealth': 'Platform health',
    'nav.platformHealth.description':
        'The overall verdict: services, ingress, engine and artifacts',
    'nav.heartbeats': 'Heartbeats',
    'nav.heartbeats.description':
        'Dead-man switches for cron jobs, sidecars and backups',
    'nav.backups': 'Backups',
    'nav.backups.description':
        'Platform database snapshots, downloads and restores',
    'nav.upgrade': 'Upgrade',
    'nav.upgrade.description':
        'The platform upgrade journal: plan, begin, apply and rollback',
    'nav.settings': 'Settings',
    'nav.settings.description':
        'Your account, company defaults and the platform',
    'nav.kubernetes': 'Kubernetes',
    'nav.kubernetes.description':
        'Clusters the runtime deploys to, and their default',
    'nav.approvals': 'Approvals',
    'nav.approvals.description': 'Requests waiting for a second pair of eyes',
    'nav.assistant': 'Assistant',
    'nav.assistant.description': 'Ask about the platform and stage suggestions',
    'nav.inbox': 'Inbox',

    // ── Navigation: palette groups ──────────────────────────────────────────
    'deep.group.infrastructure': 'Infrastructure',
    'deep.group.groups': 'Groups',
    'deep.group.databases': 'Databases',
    'deep.group.deployments': 'Deployments',
    'deep.group.fleet': 'Fleet',
    'deep.group.network': 'Network',
    'deep.group.access': 'Access',
    'deep.group.settings': 'Settings',
    'deep.chatops': 'ChatOps',
    'deep.workloadIdentity': 'Workload identity',

    // ── Navigation: palette destinations ────────────────────────────────────
    'deep.infrastructure': 'Infrastructure map',
    'deep.shared': 'Shared services',
    'deep.allServices': 'All services',
    'deep.allGroups': 'All groups and services',
    'deep.managedDatabases': 'Managed databases',
    'deep.previews': 'Preview deployments',
    'deep.pullRequestPreviews': 'Pull request previews',
    'deep.insights': 'Deployment insights',
    'deep.containers': 'Containers',
    'deep.images': 'Images',
    'deep.volumes': 'Volumes',
    'deep.joinRequests': 'Join requests',
    'deep.meshMembership': 'Mesh membership',
    'deep.fleetActivity': 'Fleet activity',
    'deep.providers': 'Providers, zones and tunnels',
    'deep.middleware': 'Middleware',
    'deep.routes': 'Routes',
    'deep.certificates': 'Certificates',
    'deep.people': 'People',
    'deep.roles': 'Roles',
    'deep.invitations': 'Invitations',
    'deep.apiKeys': 'API keys',
    'deep.organizations': 'Organizations',
    'deep.auditLog': 'Audit log',
    'deep.account': 'Your account',
    'deep.company': 'Company defaults',
    'deep.node': 'Console node',
    'deep.node.description':
        'The web app, mesh agent and bootstrap configuration of the node this console talks to',
    'deep.secrets': 'Platform secrets',
    'deep.authentication': 'Authentication',
    'deep.integrations': 'Integrations',
    'deep.notifications': 'Notifications',
    'deep.statusPage': 'Status page',
    'deep.registries': 'Image registries',
    'deep.logDrains': 'Log drains',
    'deep.usage': 'Usage, cost and billing',
    'deep.billing': 'Billing and cost',
    'deep.metering': 'Metering and quotas',
    'deep.flags': 'Feature flags',

    // ── Shell chrome ────────────────────────────────────────────────────────
    'shell.signOut': 'Sign out',
    'shell.mainNav': 'Main',
    'shell.home': 'Deployer, home',
    'shell.search': 'Search',
    'shell.searchAndCommands': 'Search and commands',
    'shell.openNavigation': 'Open navigation',
    'shell.closeNavigation': 'Close navigation',
    'shell.navigation': 'Navigation',
    'shell.skipToContent': 'Skip to content',
    'shell.inbox': 'Inbox',
    'shell.inboxCountOne': 'Inbox, {count} item needs you',
    'shell.inboxCountMany': 'Inbox, {count} items need you',

    // ── Command palette ─────────────────────────────────────────────────────
    'command.goTo': 'Go to',
    'command.pages': 'Pages',
    'command.groups': 'Groups',
    'command.services': 'Services',
    'command.appearance': 'Appearance',
    'command.lightTheme': 'Light theme',
    'command.darkTheme': 'Dark theme',
    'command.systemTheme': 'System theme',

    // ── Board (home) ────────────────────────────────────────────────────────
    'board.title': 'Board',
    'board.refresh': 'Refresh',
    'board.newDeployment': 'New deployment',
    'board.rollingOut': 'Rolling out',
    'board.rollingOutMeta': '{count} now',
    'board.recent': 'Just left',
    'board.recentMeta': '{shown} of {total} deployments',
    'board.allDeployments': 'All deployments',
    'board.needsYou': 'Needs you',
    'board.openInbox': 'Open inbox',
    'board.emptyRollingTitle': 'Nothing is rolling out',
    'board.emptyRollingHint':
        'When you ship a service, its deployment appears here while it builds and rolls out.',
    'board.emptyRecentTitle': 'No deployment has finished yet',
    'board.emptyRecentHint':
        'Finished deployments (live, failed or cancelled) are listed here, newest first. Start one from New deployment above.',
    'board.emptyNeedsTitle': 'Nothing is waiting on you',
    'board.emptyNeedsHint':
        'Approvals, failed deployments and unhealthy machines show up here.',
    'board.allQuiet': 'All quiet',
    'board.rollingOutOne': 'rolling out',
    'board.rollingOutMany': 'rolling out',
    'board.needsYouOne': 'needs you',
    'board.needsYouMany': 'need you',
    'board.updated': 'Updated',
    'board.notUpdating': 'Not updating since',
    'board.blocking': 'Blocking',
    'board.needsAction': 'Needs action',

    // ── Preferences ─────────────────────────────────────────────────────────
    'preferences.title': 'Preferences',
    'preferences.description':
        'Language, keyboard shortcuts and where the theme lives. Your language is stored on your account; the theme and shortcuts are local to this browser.',
    'preferences.shortcutsNote':
        'Shortcuts work anywhere in the console. Press ? to open this same list in a dialog.',
    'preferences.appearanceTitle': 'Appearance',
    'preferences.appearanceDescription':
        "The console's theme is a browser-local choice, not an account setting.",
    'preferences.appearanceBody':
        'Use the theme toggle in the header to switch between the system theme, light and dark. The console has no density, motion, timestamp, number-format or landing-page preference yet; those controls were removed because they did not change what you saw.',
    'preferences.tableCaption': 'Keyboard shortcuts',
    'preferences.columnKeys': 'Keys',
    'preferences.columnDoes': 'Does',
    'preferences.columnWhere': 'Where',
    'preferences.then': 'then',
    'preferences.footer':
        'Language is stored on your account. The theme is remembered by this browser; the shortcut list is the same for everyone.',
    'preferences.languageTitle': 'Language',
    'preferences.languageDescription':
        'The language of the console. The choice is stored on your account and applies on every device.',
    'preferences.languageHint':
        'Takes effect immediately, including on server-rendered pages.',

    // ── Sign-in ─────────────────────────────────────────────────────────────
    'signin.slogan': 'Ship it. Watch it land.',
    'signin.heading': 'Sign in',
    'signin.subheading':
        'Use the account an administrator created for you, or the invitation you accepted.',
    'signin.emailLabel': 'Email',
    'signin.passwordLabel': 'Password',
    'signin.signIn': 'Sign in',
    'signin.signingIn': 'Signing in…',
    'signin.signInWithPasskey': 'Sign in with a passkey',
    'signin.alreadySignedIn':
        'You are already signed in. Taking you to the page you asked for…',
    'signin.or': 'or',
    'signin.continueWith': 'Continue with {provider}',
    'signin.backupCodeLabel': 'Backup code',
    'signin.authenticatorCodeLabel': 'Authenticator code',
    'signin.backupCodeHint':
        'One of the codes you saved when you turned on two-factor.',
    'signin.authenticatorCodeHint':
        'The 6 digits your authenticator app shows now.',
    'signin.trustDeviceLabel': 'Trust this device for 30 days',
    'signin.trustDeviceDescription':
        'It will not ask for a code again on this browser.',
    'signin.verifyAndSignIn': 'Verify and sign in',
    'signin.checking': 'Checking…',
    'signin.useBackupCode': 'Use a backup code',
    'signin.useAuthenticatorApp': 'Use the authenticator app',
    'signin.useDifferentAccount': 'Use a different account',
    'signin.errorEnterCredentials': 'Enter your email and password.',
    'signin.errorEnterBackupCode': 'Enter one of your backup codes.',
    'signin.errorEnterCode': 'Enter the 6 digits from your authenticator app.',

    // ── Route error boundary ────────────────────────────────────────────────
    'routeError.heading': 'The {area} could not be shown',
    'routeError.defaultArea': 'page',
    'routeError.body': 'Something failed while drawing this screen.',
    'routeError.reassuranceDefault': 'Your data is not affected.',
    'routeError.tryAgainHint':
        'Try again; if it keeps failing, check that the API is reachable or reload the page.',
    'routeError.status': 'Status',
    'routeError.code': 'Code',
    'routeError.reference': 'Reference',
    'routeError.errorReferenceLabel': 'error reference',
    'routeError.correlation': 'Correlation',
    'routeError.correlationLabel': 'correlation id',
    'routeError.details': 'Details',
    'routeError.tryAgain': 'Try again',
    'routeError.goToBoard': 'Go to the Board',
    'routeError.dashboardRecovery': 'Dashboard recovery',
    'routeError.copyDiagnostics': 'Copy diagnostics',
    'routeError.diagnosticsCopied': 'Diagnostics copied',
    'routeError.copyFailedBody': 'The browser blocked clipboard access.',
    'routeError.missingWhat': 'page at this address',
    'routeError.missingHint':
        'The link may be from before it existed, or the thing it named was deleted.',

    // ── PWA runtime (offline, update, install) ──────────────────────────────
    'pwa.offlineNoCache':
        'Offline — read-only; no cached response has been served yet',
    'pwa.offlineCached': 'Offline — showing data cached at {time}',
    'pwa.offlineBody':
        'Writes are refused while offline and nothing is queued. Reconnect, then act.',
    'pwa.updateTitle': 'A new version of Deployer is ready',
    'pwa.reload': 'Reload',
    'pwa.updateBody': 'Reload to use it. Unsaved form input is lost.',
    'pwa.installDeployer': 'Install Deployer',
    'pwa.installBody':
        'Add the console to your home screen for approvals and offline reads.',
    'pwa.notNow': 'Not now',
    'pwa.install': 'Install',

    // ── Password field ──────────────────────────────────────────────────────
    'password.show': 'Show password',
    'password.hide': 'Hide password',

    // ── Charts ──────────────────────────────────────────────────────────────
    'chart.noDataLabel': '{title}: no data',
    'chart.noData': 'No data for this period.',
    'chart.now': 'now',
    'chart.seriesNow': '{label} {value} now',
    'chart.seriesNoData': '{label} no data now',

    // ── Locale switcher ─────────────────────────────────────────────────────
    'locale.label': 'Language',
    'locale.submit': 'Apply',
    'locale.en': 'English',
    'locale.de': 'German',

    // ── Identity security: auth failures ────────────────────────────────────
    'signin.failure.rate-limited.title': 'Too many attempts',
    'signin.failure.rate-limited.explanation':
        'The server is refusing rapid sign-in attempts from this address.',
    'signin.failure.rate-limited.next':
        'Wait {seconds} seconds, then try again.',
    'signin.failure.banned.title': 'Account suspended',
    'signin.failure.banned.explanation':
        'This account is banned and cannot sign in.',
    'signin.failure.banned.next':
        'Contact an administrator if you believe this is a mistake.',
    'signin.failure.unverified.title': 'Email not verified',
    'signin.failure.unverified.explanation':
        'The address on this account has not been confirmed yet.',
    'signin.failure.unverified.next':
        'Open the verification email and follow its link, then sign in again.',
    'signin.failure.two-factor-required.title':
        'Two-factor confirmation needed',
    'signin.failure.two-factor-required.explanation':
        'The password was accepted, but this account requires a second factor.',
    'signin.failure.two-factor-required.next':
        'Enter the 6-digit code from your authenticator app, or use a backup code.',
    'signin.failure.invalid-credentials.title': 'Email or password is wrong',
    'signin.failure.invalid-credentials.explanation':
        'No account matches that email address and password.',
    'signin.failure.invalid-credentials.next':
        'Check both fields and try again. An administrator can confirm that the account exists.',
    'signin.failure.session-expired.title': 'Session expired',
    'signin.failure.session-expired.explanation':
        'This session is no longer valid for that action.',
    'signin.failure.session-expired.next':
        'Sign in again, then repeat the action.',
    'signin.failure.provider-unavailable.title': 'Sign-in service unavailable',
    'signin.failure.provider-unavailable.explanation':
        'The authentication service could not be reached, or answered with an error.',
    'signin.failure.provider-unavailable.next':
        'Retry in a moment. If it keeps failing, contact an administrator.',
    'signin.failure.passkey-rejected.title': 'Passkey not accepted',
    'signin.failure.passkey-rejected.explanation':
        'The browser cancelled the passkey check, or the credential no longer matches this account.',
    'signin.failure.passkey-rejected.next':
        'Try the passkey again, or sign in with your password.',
    'signin.failure.passkey-unsupported.title':
        'Passkeys are not available here',
    'signin.failure.passkey-unsupported.explanation':
        'This browser has no WebAuthn support, so it cannot perform a passkey check.',
    'signin.failure.passkey-unsupported.next':
        'Sign in with your password, or open this page in a browser that supports passkeys.',
    'signin.failure.invalid-code.title': 'Code not accepted',
    'signin.failure.invalid-code.explanation':
        'The authenticator code was wrong or has expired.',
    'signin.failure.invalid-code.next':
        'Enter the code the app shows now, then try again.',
    'signin.failure.invalid-backup-code.title': 'Backup code not accepted',
    'signin.failure.invalid-backup-code.explanation':
        'That backup code is wrong or has already been used.',
    'signin.failure.invalid-backup-code.next':
        'Try another unused backup code.',
    'signin.failure.origin-refused.title': 'This console is not trusted',
    'signin.failure.origin-refused.explanation':
        'The auth server refused the request because the page origin is not on its trusted list.',
    'signin.failure.origin-refused.next':
        'Reload the page. If it persists, contact an administrator about the console URL.',
    'signin.failure.sso-cancelled.title': 'Sign-in cancelled',
    'signin.failure.sso-cancelled.explanation':
        'The identity provider reported that the sign-in was cancelled.',
    'signin.failure.sso-cancelled.next':
        'Try again and approve the request, or sign in with a password.',
    'signin.failure.password-policy.title': 'Password rejected',
    'signin.failure.password-policy.explanation':
        'The new password does not meet the policy: {min} to {max} characters.',
    'signin.failure.password-policy.next':
        'Use a longer password within the limit, then try again.',
    'signin.failure.unknown.title': 'Sign-in failed',
    'signin.failure.unknown.explanation':
        'The authentication service refused the request for a reason this screen does not recognise.',
    'signin.failure.unknown.next':
        'Retry. If it keeps failing, contact an administrator.',

    // ── Identity security: sign-in screen ───────────────────────────────────
    'signin.passwordFallback': 'Or sign in with a password',
    'signin.passkeyDescription':
        'Use the passkey saved on this device. It keeps this browser signed in for 30 days without use.',
    'signin.rememberDevice': 'Remember this browser for 30 days without use',
    'signin.rememberDeviceDescription':
        'You stay signed in until you sign out, or for 30 days without use. Do not choose this on a shared computer.',

    // ── Identity security: settings, password ───────────────────────────────
    'settings.auth.password.title': 'Your password',
    'settings.auth.password.description':
        'Change the password you use to sign in. Other devices are signed out unless you clear that option.',
    'settings.auth.password.action': 'Change password',
    'settings.auth.password.current': 'Current password',
    'settings.auth.password.new': 'New password',
    'settings.auth.password.confirm': 'Confirm new password',
    'settings.auth.password.hint':
        '{min} to {max} characters. A few unrelated words make a strong one.',
    'settings.auth.password.revokeOthers': 'Also sign out other devices',
    'settings.auth.password.revokeOthersDescription':
        'On by default. You stay signed in here.',
    'settings.auth.password.success':
        'Password changed. Use the new one the next time you sign in.',
    'settings.auth.password.enterCurrent': 'Enter your current password.',
    'settings.auth.password.tooShort': 'Use at least {min} characters.',
    'settings.auth.password.mismatch': 'Type the same new password again.',
    'settings.auth.password.sameAsCurrent':
        'Choose a password different from the current one.',
    'settings.auth.password.wrongCurrent':
        'That current password is not right.',

    // ── Identity security: settings, devices ────────────────────────────────
    'settings.auth.devices.title': 'Signed-in devices',
    'settings.auth.devices.description':
        'Every browser and device that can reach this account, read from the auth store. Revoking one stops it immediately.',
    'settings.auth.devices.device': 'Device',
    'settings.auth.devices.address': 'Address',
    'settings.auth.devices.signedIn': 'Signed in',
    'settings.auth.devices.lastUsed': 'Last used',
    'settings.auth.devices.expires': 'Expires',
    'settings.auth.devices.thisDevice': 'This device',
    'settings.auth.devices.unknownDevice': 'Unknown device',
    'settings.auth.devices.notReported': 'Not reported',
    'settings.auth.devices.signOut': 'Sign out device',
    'settings.auth.devices.signOutOthers': 'Sign out other devices',
    'settings.auth.devices.confirmOne': 'Sign out {device}?',
    'settings.auth.devices.confirmOneConsequence':
        'That device is signed out at once and has to sign in again.',
    'settings.auth.devices.confirmOthers': 'Sign out every other device?',
    'settings.auth.devices.confirmOthersConsequence':
        '{count} other devices are signed out at once. This device stays signed in.',
    'settings.auth.devices.refusedTitle': 'The auth server refused',
    'settings.auth.devices.refusedOne':
        'That session was not ended. It may already be gone: refresh the list and try again.',
    'settings.auth.devices.refusedOthers':
        'The other sessions were not ended. Refresh the list and try again.',
    'settings.auth.devices.emptyTitle': 'No sessions found',
    'settings.auth.devices.emptyHint':
        'Your own session should be listed here. Refresh the page; if it stays empty, sign in again.',
    'settings.auth.devices.actionsFor': 'Actions for {device}',
} as const

export type MessageKey = keyof typeof en
