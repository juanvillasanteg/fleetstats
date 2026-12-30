// French. Keys as in en.ts; any key left out shows in English.
export default {
  id: 'fr',
  strings: {
    // --- shared ---------------------------------------------------------------------------------
    'punct.semicolon': ' ; ',
    'punct.comma': ', ',
    'punct.sentence': ' ',
    'level.ok': 'OK',
    'level.busy': 'occupé',
    'level.strained': 'saturé',
    'level.critical': 'critique',
    'level.unknown': 'inconnu',
    'pressure.normal': 'normale',
    'pressure.warning': 'élevée',
    'pressure.critical': 'critique',
    'state.connecting': 'connexion',
    'state.online': 'en ligne',
    'state.offline': 'hors ligne',
    'lost.stale': 'relevés interrompus',
    'lost.gone': 'ne répond plus',
    'unit.seconds': '{n} s',
    'unit.minutes': '{n} min',
    'unit.hours': '{n} h',

    // --- health reasons (src/health.ts, src/merge.ts) -------------------------------------------
    'reason.cpu': 'CPU {pct}% ≥ {at}%',
    'reason.memory': 'mémoire {pct}% ≥ {at}%',
    'reason.pressure': 'pression mémoire {pct}% ≥ {at}%',
    'reason.macPressure': 'pression mémoire macOS {level}',
    'reason.macPressureLeft': 'pression mémoire macOS {level}, {left}% disponible',
    'reason.ram': 'RAM utilisée à {pct}% ({used} sur {total} GB) ≥ {at}%',
    'reason.swap': 'écriture en swap à {rate} MB/s pendant 30 s, avec {swap} GB de swap utilisés (≥ {quarter} GB, soit un quart de la RAM)',
    'reason.lost': '{what} ; dernier relevé : {summary}',

    // --- a memory reading in words (src/health.ts memorySummary) --------------------------------
    'summary.unknown': 'mémoire inconnue',
    'summary.pressureLevel': 'pression mémoire {level}',
    'summary.pressure': 'pression mémoire {pct}%',
    'summary.memory': 'mémoire {pct}%',
    'summary.pressureOf': 'pression mémoire {pct}% sur {total} GB',
    'summary.memoryOf': 'mémoire {pct}% sur {total} GB',
    'summary.used': '{used} sur {total} GB utilisés',
    'summary.swap': 'swap {gb} GB',

    // --- status bar (src/status-bar.ts) ---------------------------------------------------------
    'status.cpu': 'CPU {pct}',
    'status.gpu': 'GPU {pct}',
    'status.cpuEstimate': 'CPU ~{pct} (estimation)',
    'status.memUnavailable': 'mémoire indisponible',
    'status.mem': 'mém. {pct}',
    'status.ramUsed': 'RAM utilisée {pct} ({used}/{total} GB)',
    'status.swap': ' · swap {gb} GB',
    'status.pressureLevel': ' · pression mémoire {level}',
    'status.pressure': 'pression mémoire {pct}',
    'status.levelWhy': '{level} ({why})',
    'status.named': '{name} : {what}',
    'status.hosts': { one: '{count} machine', many: '{count} machines', other: '{count} machines' },
    'status.hostsOf': { one: '{on}/{count} machine', many: '{on}/{count} machines', other: '{on}/{count} machines' },
    'status.more': { one: '{count} machine de plus', many: '{count} machines de plus', other: '{count} machines de plus' },
    'status.moreInTrouble': ' (dont {count} en difficulté)',
    'status.moreWrong': ' · {count} de plus',
    'status.lineNow': ' · maintenant {figures}',
    'status.lineLost': '{name} : {what} · dernier relevé : {summary}{now}',
    'status.lineState': '{name} : {state}',

    // --- memory alerts (src/alerts.ts) ----------------------------------------------------------
    'alert.someMachine': 'Une machine appairée',
    'alert.title': '{name} : {headline}',
    'alert.staleTitle': '{name} : relevés interrompus',
    'alert.goneTitle': '{name} ne répond plus',
    'alert.staleWhy': ' Orca parvient toujours à la joindre, mais ses relevés FleetStats n’arrivent plus.',
    'alert.lostBody': 'Dernier relevé : {summary}.{why}',
    'alert.lostBodyAgo': 'Dernier relevé, il y a {ago} : {summary}.{why}',
    'alert.testTitle': 'Alerte de test : tout va bien',
    'alert.testBody': 'Vous avez lancé « FleetStats: Send a test alert ». Si vous lisez ceci, les alertes mémoire de FleetStats vous parviennent bien sur cet ordinateur.{off}',
    'alert.testOff': ' Les alertes mémoire sont désactivées dans les paramètres de FleetStats : les vraies alertes ne s’affichent donc pas.',
    'alert.memoryLevel': 'état mémoire {level}',
    'alert.pressureNumbers': 'Pression mémoire {pct}%, {total} GB de RAM',
    'alert.memoryNumbers': 'Mémoire {pct}% sur {total} GB',
    'alert.still': 'Toujours critique. ',
    'alert.late': ' (relevé il y a {ago})',
    'alert.sentence': '{text}.',
    'alert.why': 'État mémoire {level} : {why}.',

    // --- an alert of a disk (src/disk-alerts.ts) -------------------------------------------------
    'alert.disk': 'Son disque est presque plein : {free} libres sur {total}',
    'alert.otherDisk': 'L’un de ses disques est presque plein : {free} libres sur {total}',

    // --- the Orca CLI (src/cli.ts, src/poller.ts) -------------------------------------------------
    'cli.notSent': 'Ses relevés n’ont pas pu être envoyés à ce panneau',
    'cli.timedOut': '{command} a expiré',
    'cli.tooLarge': 'La sortie d’Orca CLI dépasse la limite',
    'cli.reportedError': 'Orca CLI a signalé une erreur',
    'cli.noJson': 'Orca CLI n’a renvoyé aucun JSON',
    'cli.missing': 'Orca CLI introuvable',
    'cli.unexpectedAnswer': 'Réponse de diagnostic inattendue'
  }
}
