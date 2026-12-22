import type { MessageKey } from './en'

/**
 * The German catalog.
 *
 * Typed as `Record<MessageKey, string>`: adding an English key without its German
 * counterpart is a compile error, which is the whole point of the flat catalog.
 * Translations may be revised freely; the keys are the contract.
 */
export const de: Record<MessageKey, string> = {
    // ── Navigation: daily work ──────────────────────────────────────────────
    'nav.board': 'Übersicht',
    'nav.board.description': 'Was gerade ausgerollt wird und was dich braucht',
    'nav.search': 'Suche',
    'nav.search.description':
        'Projekte, Dienste, Releases, Datenbanken und mehr finden',
    'nav.groups': 'Gruppen',
    'nav.groups.description':
        'Der Baum aus Gruppen und Diensten, von der Firma bis nach unten',
    'nav.infrastructure': 'Infrastruktur',
    'nav.infrastructure.description':
        'Die Karte der Dienste und ihrer Abhängigkeiten',
    'nav.shared': 'Gemeinsame Dienste',
    'nav.shared.description': 'Dienste, die andere Gruppen nutzen',
    'nav.databases': 'Datenbanken',
    'nav.databases.description':
        'Verwaltete Postgres-, MySQL-, MariaDB-, MongoDB- und Redis-Instanzen',
    'nav.dr': 'Notfallwiederherstellung',
    'nav.dr.description':
        'Multi-Region-Failover-Ausführung und Game-Day-Übungen',
    'nav.connectors': 'Konnektoren',
    'nav.connectors.description':
        'Externe PostgreSQL-, MySQL- und SQLite-Datenbanken mit schreibgeschützter Abfragekonsole',
    'nav.storage': 'Speicher',
    'nav.storage.description':
        'Objektspeicher-Buckets, Zugangsdaten, Lebenszyklus und Nutzung',
    'nav.builds': 'Builds',
    'nav.builds.description':
        'Builder-Läufe, Artefakte und die Projekt-Registry',
    'nav.schedules': 'Zeitpläne',
    'nav.schedules.description':
        'Cron-Jobs und einmalige Aufgaben mit Pause, Wiederholungen und Verlauf',
    'nav.onCall': 'Bereitschaft',
    'nav.onCall.description':
        'Wer gerade Bereitschaft hat, aktive Vertretungen und letzte Eskalationen',
    'nav.templates': 'Vorlagen',
    'nav.templates.description':
        'Apps und Datenbanken mit einem Klick, inklusive Prüfung und Upgrades',
    'nav.releases': 'Deployments',
    'nav.releases.description': 'Rollouts, Vorschauen und Freigaben',
    'nav.edge': 'Edge',
    'nav.edge.description':
        'Edge-Funktionen, Deploys und CDN-Cache-Richtlinien',
    'nav.fleet': 'Flotte',
    'nav.fleet.description': 'Knoten, Container, Images und Volumes',
    'nav.webhooks': 'Webhooks',
    'nav.webhooks.description': 'Signierte ausgehende Ereigniszustellungen',
    'nav.requests': 'Anfragen',
    'nav.requests.description':
        'Traefik-Zugriffsprotokolle: Verkehr, Fehler und Latenz',
    'nav.logs': 'Protokolle',
    'nav.logs.description':
        'Gespeicherte Ausgaben aller Dienste, die du sehen kannst',
    'nav.network': 'Netzwerk',
    'nav.network.description': 'Anbieter, Tunnel und DNS',

    // ── Navigation: administration ──────────────────────────────────────────
    'nav.access': 'Zugriff',
    'nav.access.description': 'Personen, Rollen, Einladungen und API-Schlüssel',
    'nav.organizations': 'Organisationen',
    'nav.organizations.description':
        'Mandanten, Mitgliedschaften und Organisationseinladungen',
    'nav.audit': 'Audit',
    'nav.audit.description':
        'Das manipulationssichere Protokoll privilegierter Plattformänderungen',
    'nav.metrics': 'Metriken',
    'nav.metrics.description': 'Betriebskennzahlen und Alarmsignale',
    'nav.traces': 'Traces',
    'nav.traces.description':
        'Den Collector nach einem verteilten Trace durchsuchen',
    'nav.dashboards': 'Dashboards',
    'nav.dashboards.description': 'Gespeicherte Metrikansichten und Panels',
    'nav.platformHealth': 'Plattformzustand',
    'nav.platformHealth.description':
        'Das Gesamturteil: Dienste, Ingress, Engine und Artefakte',
    'nav.heartbeats': 'Heartbeats',
    'nav.heartbeats.description':
        'Dead-Man-Schalter für Cron-Jobs, Sidecars und Backups',
    'nav.backups': 'Backups',
    'nav.backups.description':
        'Snapshots, Downloads und Wiederherstellungen der Plattformdatenbank',
    'nav.upgrade': 'Upgrade',
    'nav.upgrade.description':
        'Das Upgrade-Journal der Plattform: planen, beginnen, anwenden und zurückrollen',
    'nav.settings': 'Einstellungen',
    'nav.settings.description': 'Dein Konto, Firmenstandards und die Plattform',
    'nav.kubernetes': 'Kubernetes',
    'nav.kubernetes.description':
        'Cluster, in die die Runtime deployt, und ihr Standard',
    'nav.approvals': 'Freigaben',
    'nav.approvals.description': 'Anfragen, die auf eine zweite Person warten',
    'nav.assistant': 'Assistent',
    'nav.assistant.description':
        'Frag die Plattform und bereite Vorschläge vor',
    'nav.inbox': 'Posteingang',

    // ── Navigation: palette groups ──────────────────────────────────────────
    'deep.group.infrastructure': 'Infrastruktur',
    'deep.group.groups': 'Gruppen',
    'deep.group.databases': 'Datenbanken',
    'deep.group.deployments': 'Deployments',
    'deep.group.fleet': 'Flotte',
    'deep.group.network': 'Netzwerk',
    'deep.group.access': 'Zugriff',
    'deep.group.settings': 'Einstellungen',
    'deep.chatops': 'ChatOps',
    'deep.workloadIdentity': 'Workload-Identität',

    // ── Navigation: palette destinations ────────────────────────────────────
    'deep.infrastructure': 'Infrastrukturkarte',
    'deep.shared': 'Gemeinsame Dienste',
    'deep.allServices': 'Alle Dienste',
    'deep.allGroups': 'Alle Gruppen und Dienste',
    'deep.managedDatabases': 'Verwaltete Datenbanken',
    'deep.previews': 'Vorschau-Deployments',
    'deep.pullRequestPreviews': 'Pull-Request-Vorschauen',
    'deep.insights': 'Deployment-Einblicke',
    'deep.containers': 'Container',
    'deep.images': 'Images',
    'deep.volumes': 'Volumes',
    'deep.joinRequests': 'Beitrittsanfragen',
    'deep.meshMembership': 'Mesh-Mitgliedschaft',
    'deep.fleetActivity': 'Flottenaktivität',
    'deep.providers': 'Anbieter, Zonen und Tunnel',
    'deep.middleware': 'Middleware',
    'deep.routes': 'Routen',
    'deep.certificates': 'Zertifikate',
    'deep.people': 'Personen',
    'deep.roles': 'Rollen',
    'deep.invitations': 'Einladungen',
    'deep.apiKeys': 'API-Schlüssel',
    'deep.organizations': 'Organisationen',
    'deep.auditLog': 'Audit-Protokoll',
    'deep.account': 'Dein Konto',
    'deep.company': 'Firmenstandards',
    'deep.node': 'Konsolenknoten',
    'deep.node.description':
        'Die Web-App, der Mesh-Agent und die Bootstrap-Konfiguration des Knotens, mit dem diese Konsole spricht',
    'deep.secrets': 'Plattformgeheimnisse',
    'deep.authentication': 'Authentifizierung',
    'deep.integrations': 'Integrationen',
    'deep.notifications': 'Benachrichtigungen',
    'deep.statusPage': 'Statusseite',
    'deep.registries': 'Image-Registries',
    'deep.logDrains': 'Log-Drains',
    'deep.usage': 'Nutzung, Kosten und Abrechnung',
    'deep.billing': 'Abrechnung und Kosten',
    'deep.metering': 'Messung und Kontingente',
    'deep.flags': 'Feature-Flags',

    // ── Shell chrome ────────────────────────────────────────────────────────
    'shell.signOut': 'Abmelden',
    'shell.mainNav': 'Hauptnavigation',
    'shell.home': 'Deployer, Startseite',
    'shell.search': 'Suchen',
    'shell.searchAndCommands': 'Suchen und Befehle',
    'shell.openNavigation': 'Navigation öffnen',
    'shell.closeNavigation': 'Navigation schließen',
    'shell.navigation': 'Navigation',
    'shell.skipToContent': 'Zum Inhalt springen',
    'shell.inbox': 'Posteingang',
    'shell.inboxCountOne': 'Posteingang, {count} Eintrag braucht dich',
    'shell.inboxCountMany': 'Posteingang, {count} Einträge brauchen dich',

    // ── Command palette ─────────────────────────────────────────────────────
    'command.goTo': 'Springe zu',
    'command.pages': 'Seiten',
    'command.groups': 'Gruppen',
    'command.services': 'Dienste',
    'command.appearance': 'Darstellung',
    'command.lightTheme': 'Helles Design',
    'command.darkTheme': 'Dunkles Design',
    'command.systemTheme': 'Systemdesign',

    // ── Board (home) ────────────────────────────────────────────────────────
    'board.title': 'Übersicht',
    'board.refresh': 'Aktualisieren',
    'board.newDeployment': 'Neues Deployment',
    'board.rollingOut': 'Wird ausgerollt',
    'board.rollingOutMeta': '{count} jetzt',
    'board.recent': 'Gerade abgeschlossen',
    'board.recentMeta': '{shown} von {total} Deployments',
    'board.allDeployments': 'Alle Deployments',
    'board.needsYou': 'Braucht dich',
    'board.openInbox': 'Posteingang öffnen',
    'board.emptyRollingTitle': 'Es wird gerade nichts ausgerollt',
    'board.emptyRollingHint':
        'Wenn du einen Dienst auslieferst, erscheint sein Deployment hier, während es gebaut und ausgerollt wird.',
    'board.emptyRecentTitle': 'Noch kein Deployment abgeschlossen',
    'board.emptyRecentHint':
        'Abgeschlossene Deployments (live, fehlgeschlagen oder abgebrochen) erscheinen hier, das neueste zuerst. Starte eines über „Neues Deployment“ oben.',
    'board.emptyNeedsTitle': 'Nichts wartet auf dich',
    'board.emptyNeedsHint':
        'Freigaben, fehlgeschlagene Deployments und ungesunde Maschinen erscheinen hier.',
    'board.allQuiet': 'Alles ruhig',
    'board.rollingOutOne': 'wird ausgerollt',
    'board.rollingOutMany': 'werden ausgerollt',
    'board.needsYouOne': 'braucht dich',
    'board.needsYouMany': 'brauchen dich',
    'board.updated': 'Aktualisiert',
    'board.notUpdating': 'Keine Aktualisierung seit',
    'board.blocking': 'Blockierend',
    'board.needsAction': 'Handlung nötig',

    // ── Preferences ─────────────────────────────────────────────────────────
    'preferences.title': 'Präferenzen',
    'preferences.description':
        'Sprache, Tastenkürzel und wo das Design zu finden ist. Deine Sprache wird im Konto gespeichert; Design und Tastenkürzel gelten nur in diesem Browser.',
    'preferences.shortcutsNote':
        'Tastenkürzel funktionieren überall in der Konsole. Drücke ?, um dieselbe Liste in einem Dialog zu öffnen.',
    'preferences.appearanceTitle': 'Darstellung',
    'preferences.appearanceDescription':
        'Das Design der Konsole gilt nur in diesem Browser und ist keine Kontoeinstellung.',
    'preferences.appearanceBody':
        'Wechsle über den Design-Schalter in der Kopfzeile zwischen Systemdesign, Hell und Dunkel. Die Konsole hat noch keine Einstellungen für Dichte, Bewegung, Zeitstempel, Zahlenformat oder Startseite; diese Regler wurden entfernt, weil sie nichts an der Ansicht geändert haben.',
    'preferences.tableCaption': 'Tastenkürzel',
    'preferences.columnKeys': 'Tasten',
    'preferences.columnDoes': 'Wirkung',
    'preferences.columnWhere': 'Wo',
    'preferences.then': 'dann',
    'preferences.footer':
        'Die Sprache wird in deinem Konto gespeichert. Das Design merkt sich dieser Browser; die Tastenkürzel sind für alle gleich.',
    'preferences.languageTitle': 'Sprache',
    'preferences.languageDescription':
        'Die Sprache der Konsole. Die Auswahl wird in deinem Konto gespeichert und gilt auf jedem Gerät.',
    'preferences.languageHint':
        'Wirkt sofort, auch auf serverseitig gerenderten Seiten.',

    // ── Sign-in ─────────────────────────────────────────────────────────────
    'signin.slogan': 'Ausrollen. Ankommen sehen.',
    'signin.heading': 'Anmelden',
    'signin.subheading':
        'Melde dich mit dem Konto an, das ein Admin für dich erstellt hat, oder mit der Einladung, die du angenommen hast.',
    'signin.emailLabel': 'E-Mail',
    'signin.passwordLabel': 'Passwort',
    'signin.signIn': 'Anmelden',
    'signin.signingIn': 'Anmeldung läuft…',
    'signin.signInWithPasskey': 'Mit Passkey anmelden',
    'signin.alreadySignedIn':
        'Du bist bereits angemeldet. Du wirst zur gewünschten Seite gebracht…',
    'signin.or': 'oder',
    'signin.continueWith': 'Weiter mit {provider}',
    'signin.backupCodeLabel': 'Backup-Code',
    'signin.authenticatorCodeLabel': 'Authenticator-Code',
    'signin.backupCodeHint':
        'Einer der Codes, die du beim Aktivieren der Zwei-Faktor-Authentifizierung gespeichert hast.',
    'signin.authenticatorCodeHint':
        'Die 6 Ziffern, die deine Authenticator-App gerade zeigt.',
    'signin.trustDeviceLabel': 'Diesem Gerät 30 Tage lang vertrauen',
    'signin.trustDeviceDescription':
        'In diesem Browser wird kein Code mehr abgefragt.',
    'signin.verifyAndSignIn': 'Prüfen und anmelden',
    'signin.checking': 'Prüfung läuft…',
    'signin.useBackupCode': 'Backup-Code verwenden',
    'signin.useAuthenticatorApp': 'Authenticator-App verwenden',
    'signin.useDifferentAccount': 'Anderes Konto verwenden',
    'signin.errorEnterCredentials': 'Gib deine E-Mail und dein Passwort ein.',
    'signin.errorEnterBackupCode': 'Gib einen deiner Backup-Codes ein.',
    'signin.errorEnterCode':
        'Gib die 6 Ziffern aus deiner Authenticator-App ein.',

    // ── Route error boundary ────────────────────────────────────────────────
    'routeError.heading': 'Der Bereich {area} konnte nicht angezeigt werden',
    'routeError.defaultArea': 'Seite',
    'routeError.body':
        'Beim Darstellen dieser Seite ist ein Fehler aufgetreten.',
    'routeError.reassuranceDefault': 'Deine Daten sind nicht betroffen.',
    'routeError.tryAgainHint':
        'Versuche es erneut; bleibt der Fehler, prüfe, ob die API erreichbar ist, oder lade die Seite neu.',
    'routeError.status': 'Status',
    'routeError.code': 'Code',
    'routeError.reference': 'Referenz',
    'routeError.errorReferenceLabel': 'Fehlerreferenz',
    'routeError.correlation': 'Korrelation',
    'routeError.correlationLabel': 'Korrelations-ID',
    'routeError.details': 'Details',
    'routeError.tryAgain': 'Erneut versuchen',
    'routeError.goToBoard': 'Zur Übersicht',
    'routeError.dashboardRecovery': 'Dashboard-Wiederherstellung',
    'routeError.copyDiagnostics': 'Diagnose kopieren',
    'routeError.diagnosticsCopied': 'Diagnose kopiert',
    'routeError.copyFailedBody':
        'Der Browser hat den Zugriff auf die Zwischenablage blockiert.',
    'routeError.missingWhat': 'Seite unter dieser Adresse',
    'routeError.missingHint':
        'Der Link stammt vielleicht von einer früheren Adresse, oder das Benannte wurde gelöscht.',

    // ── PWA runtime (offline, update, install) ──────────────────────────────
    'pwa.offlineNoCache':
        'Offline — nur lesend; noch keine zwischengespeicherte Antwort wurde ausgeliefert',
    'pwa.offlineCached':
        'Offline — Daten werden gezeigt, zwischengespeichert um {time}',
    'pwa.offlineBody':
        'Schreiben wird offline abgelehnt; nichts wird vorgemerkt. Verbinde dich erneut und versuche es dann.',
    'pwa.updateTitle': 'Eine neue Version von Deployer ist bereit',
    'pwa.reload': 'Neu laden',
    'pwa.updateBody':
        'Lade neu, um sie zu verwenden. Nicht gespeicherte Eingaben gehen verloren.',
    'pwa.installDeployer': 'Deployer installieren',
    'pwa.installBody':
        'Füge die Konsole zu deinem Startbildschirm hinzu — für Freigaben und Offline-Lektüre.',
    'pwa.notNow': 'Nicht jetzt',
    'pwa.install': 'Installieren',

    // ── Password field ──────────────────────────────────────────────────────
    'password.show': 'Passwort anzeigen',
    'password.hide': 'Passwort verbergen',

    // ── Charts ──────────────────────────────────────────────────────────────
    'chart.noDataLabel': '{title}: keine Daten',
    'chart.noData': 'Keine Daten für diesen Zeitraum.',
    'chart.now': 'jetzt',
    'chart.seriesNow': '{label} {value} jetzt',
    'chart.seriesNoData': '{label} keine Daten jetzt',

    // ── Locale switcher ─────────────────────────────────────────────────────
    'locale.label': 'Sprache',
    'locale.submit': 'Übernehmen',
    'locale.en': 'Englisch',
    'locale.de': 'Deutsch',

    // ── Identity security: auth failures ────────────────────────────────────
    'signin.failure.rate-limited.title': 'Zu viele Versuche',
    'signin.failure.rate-limited.explanation':
        'Der Server lehnt schnelle Anmeldeversuche von dieser Adresse ab.',
    'signin.failure.rate-limited.next':
        'Warte {seconds} Sekunden und versuche es dann erneut.',
    'signin.failure.banned.title': 'Konto gesperrt',
    'signin.failure.banned.explanation':
        'Dieses Konto ist gesperrt und kann sich nicht anmelden.',
    'signin.failure.banned.next':
        'Wende dich an einen Admin, wenn du glaubst, dass das ein Fehler ist.',
    'signin.failure.unverified.title': 'E-Mail nicht bestätigt',
    'signin.failure.unverified.explanation':
        'Die Adresse auf diesem Konto wurde noch nicht bestätigt.',
    'signin.failure.unverified.next':
        'Öffne die Bestätigungs-E-Mail und folge ihrem Link, dann melde dich erneut an.',
    'signin.failure.two-factor-required.title': 'Zwei-Faktor-Bestätigung nötig',
    'signin.failure.two-factor-required.explanation':
        'Das Passwort wurde akzeptiert, aber dieses Konto erfordert einen zweiten Faktor.',
    'signin.failure.two-factor-required.next':
        'Gib den 6-stelligen Code aus deiner Authenticator-App ein oder nutze einen Backup-Code.',
    'signin.failure.invalid-credentials.title':
        'E-Mail oder Passwort ist falsch',
    'signin.failure.invalid-credentials.explanation':
        'Kein Konto passt zu dieser E-Mail-Adresse und diesem Passwort.',
    'signin.failure.invalid-credentials.next':
        'Prüfe beide Felder und versuche es erneut. Ein Admin kann bestätigen, dass das Konto existiert.',
    'signin.failure.session-expired.title': 'Sitzung abgelaufen',
    'signin.failure.session-expired.explanation':
        'Diese Sitzung gilt für diese Aktion nicht mehr.',
    'signin.failure.session-expired.next':
        'Melde dich erneut an und wiederhole die Aktion dann.',
    'signin.failure.provider-unavailable.title':
        'Anmeldedienst nicht verfügbar',
    'signin.failure.provider-unavailable.explanation':
        'Der Authentifizierungsdienst konnte nicht erreicht werden oder hat mit einem Fehler geantwortet.',
    'signin.failure.provider-unavailable.next':
        'Versuche es in einem Moment erneut. Wenn es weiter fehlschlägt, wende dich an einen Admin.',
    'signin.failure.passkey-rejected.title': 'Passkey nicht akzeptiert',
    'signin.failure.passkey-rejected.explanation':
        'Der Browser hat die Passkey-Prüfung abgebrochen, oder die Zugangsdaten passen nicht mehr zu diesem Konto.',
    'signin.failure.passkey-rejected.next':
        'Versuche den Passkey erneut oder melde dich mit deinem Passwort an.',
    'signin.failure.passkey-unsupported.title':
        'Passkeys sind hier nicht verfügbar',
    'signin.failure.passkey-unsupported.explanation':
        'Dieser Browser unterstützt kein WebAuthn und kann daher keine Passkey-Prüfung durchführen.',
    'signin.failure.passkey-unsupported.next':
        'Melde dich mit deinem Passwort an oder öffne diese Seite in einem Browser, der Passkeys unterstützt.',
    'signin.failure.invalid-code.title': 'Code nicht akzeptiert',
    'signin.failure.invalid-code.explanation':
        'Der Authenticator-Code war falsch oder ist abgelaufen.',
    'signin.failure.invalid-code.next':
        'Gib den Code ein, den die App gerade zeigt, und versuche es erneut.',
    'signin.failure.invalid-backup-code.title': 'Backup-Code nicht akzeptiert',
    'signin.failure.invalid-backup-code.explanation':
        'Dieser Backup-Code ist falsch oder wurde bereits verwendet.',
    'signin.failure.invalid-backup-code.next':
        'Versuche einen anderen, noch nicht verwendeten Backup-Code.',
    'signin.failure.origin-refused.title': 'Diese Konsole ist nicht zugelassen',
    'signin.failure.origin-refused.explanation':
        'Der Auth-Server hat die Anfrage abgelehnt, weil der Seitenursprung nicht auf seiner Vertrauensliste steht.',
    'signin.failure.origin-refused.next':
        'Lade die Seite neu. Wenn es bestehen bleibt, wende dich wegen der Konsolen-URL an einen Admin.',
    'signin.failure.sso-cancelled.title': 'Anmeldung abgebrochen',
    'signin.failure.sso-cancelled.explanation':
        'Der Identitätsanbieter hat gemeldet, dass die Anmeldung abgebrochen wurde.',
    'signin.failure.sso-cancelled.next':
        'Versuche es erneut und bestätige die Anfrage, oder melde dich mit einem Passwort an.',
    'signin.failure.password-policy.title': 'Passwort abgelehnt',
    'signin.failure.password-policy.explanation':
        'Das neue Passwort erfüllt die Richtlinie nicht: {min} bis {max} Zeichen.',
    'signin.failure.password-policy.next':
        'Verwende ein längeres Passwort innerhalb des Limits und versuche es erneut.',
    'signin.failure.unknown.title': 'Anmeldung fehlgeschlagen',
    'signin.failure.unknown.explanation':
        'Der Authentifizierungsdienst hat die Anfrage aus einem Grund abgelehnt, den dieser Bildschirm nicht erkennt.',
    'signin.failure.unknown.next':
        'Versuche es erneut. Wenn es weiter fehlschlägt, wende dich an einen Admin.',

    // ── Identity security: sign-in screen ───────────────────────────────────
    'signin.passwordFallback': 'Oder melde dich mit einem Passwort an',
    'signin.passkeyDescription':
        'Nutze den Passkey, der auf diesem Gerät gespeichert ist. Damit bleibst du in diesem Browser 30 Tage ohne Nutzung angemeldet.',
    'signin.rememberDevice': 'Diesen Browser für 30 Tage ohne Nutzung merken',
    'signin.rememberDeviceDescription':
        'Du bleibst angemeldet, bis du dich abmeldest oder 30 Tage lang nicht nutzt. Wähle das nicht auf einem gemeinsam genutzten Computer.',

    // ── Identity security: settings, password ───────────────────────────────
    'settings.auth.password.title': 'Dein Passwort',
    'settings.auth.password.description':
        'Ändere das Passwort, mit dem du dich anmeldest. Andere Geräte werden abgemeldet, außer du deaktivierst diese Option.',
    'settings.auth.password.action': 'Passwort ändern',
    'settings.auth.password.current': 'Aktuelles Passwort',
    'settings.auth.password.new': 'Neues Passwort',
    'settings.auth.password.confirm': 'Neues Passwort bestätigen',
    'settings.auth.password.hint':
        '{min} bis {max} Zeichen. Ein paar zusammenhanglose Wörter ergeben ein starkes Passwort.',
    'settings.auth.password.revokeOthers': 'Auch andere Geräte abmelden',
    'settings.auth.password.revokeOthersDescription':
        'Standardmäßig aktiviert. Du bleibst hier angemeldet.',
    'settings.auth.password.success':
        'Passwort geändert. Verwende das neue beim nächsten Anmelden.',
    'settings.auth.password.enterCurrent': 'Gib dein aktuelles Passwort ein.',
    'settings.auth.password.tooShort': 'Verwende mindestens {min} Zeichen.',
    'settings.auth.password.mismatch': 'Gib dasselbe neue Passwort erneut ein.',
    'settings.auth.password.sameAsCurrent':
        'Wähle ein Passwort, das sich vom aktuellen unterscheidet.',
    'settings.auth.password.wrongCurrent':
        'Dieses aktuelle Passwort stimmt nicht.',

    // ── Identity security: settings, devices ────────────────────────────────
    'settings.auth.devices.title': 'Angemeldete Geräte',
    'settings.auth.devices.description':
        'Jeder Browser und jedes Gerät, das auf dieses Konto zugreifen kann, gelesen aus dem Auth-Speicher. Das Widerrufen eines Geräts stoppt es sofort.',
    'settings.auth.devices.device': 'Gerät',
    'settings.auth.devices.address': 'Adresse',
    'settings.auth.devices.signedIn': 'Angemeldet',
    'settings.auth.devices.lastUsed': 'Zuletzt verwendet',
    'settings.auth.devices.expires': 'Läuft ab',
    'settings.auth.devices.thisDevice': 'Dieses Gerät',
    'settings.auth.devices.unknownDevice': 'Unbekanntes Gerät',
    'settings.auth.devices.notReported': 'Nicht angegeben',
    'settings.auth.devices.signOut': 'Gerät abmelden',
    'settings.auth.devices.signOutOthers': 'Andere Geräte abmelden',
    'settings.auth.devices.confirmOne': '{device} abmelden?',
    'settings.auth.devices.confirmOneConsequence':
        'Dieses Gerät wird sofort abgemeldet und muss sich erneut anmelden.',
    'settings.auth.devices.confirmOthers': 'Alle anderen Geräte abmelden?',
    'settings.auth.devices.confirmOthersConsequence':
        '{count} andere Geräte werden sofort abgemeldet. Dieses Gerät bleibt angemeldet.',
    'settings.auth.devices.refusedTitle': 'Der Auth-Server hat abgelehnt',
    'settings.auth.devices.refusedOne':
        'Diese Sitzung wurde nicht beendet. Sie kann bereits weg sein: Aktualisiere die Liste und versuche es erneut.',
    'settings.auth.devices.refusedOthers':
        'Die anderen Sitzungen wurden nicht beendet. Aktualisiere die Liste und versuche es erneut.',
    'settings.auth.devices.emptyTitle': 'Keine Sitzungen gefunden',
    'settings.auth.devices.emptyHint':
        'Deine eigene Sitzung sollte hier stehen. Aktualisiere die Seite; wenn sie leer bleibt, melde dich erneut an.',
    'settings.auth.devices.actionsFor': 'Aktionen für {device}',
}
