// Spanish. Keys as in en.ts; any key left out shows in English.
export default {
  id: 'es',
  strings: {
    // --- shared ---------------------------------------------------------------------------------
    'punct.semicolon': '; ',
    'punct.comma': ', ',
    'punct.sentence': ' ',
    'level.ok': 'OK',
    'level.busy': 'ocupado',
    'level.strained': 'al límite',
    'level.critical': 'crítico',
    'level.unknown': 'desconocido',
    'pressure.normal': 'normal',
    'pressure.warning': 'elevada',
    'pressure.critical': 'crítica',
    'state.connecting': 'conectando',
    'state.online': 'en línea',
    'state.offline': 'sin conexión',
    'lost.stale': 'lecturas detenidas',
    'lost.gone': 'dejó de responder',
    'unit.seconds': '{n} s',
    'unit.minutes': '{n} min',
    'unit.hours': '{n} h',

    // --- health reasons (src/health.ts, src/merge.ts) -------------------------------------------
    'reason.cpu': 'CPU {pct}% ≥ {at}%',
    'reason.memory': 'memoria {pct}% ≥ {at}%',
    'reason.pressure': 'presión de memoria {pct}% ≥ {at}%',
    'reason.macPressure': 'presión de memoria {level} en macOS',
    'reason.macPressureLeft': 'presión de memoria {level} en macOS, {left}% disponible',
    'reason.ram': 'RAM {pct}% en uso ({used} de {total} GB) ≥ {at}%',
    'reason.swap': 'enviando {rate} MB/s a intercambio durante 30 s con {swap} GB de intercambio en uso (≥ {quarter} GB, una cuarta parte de la RAM)',
    'reason.lost': '{what}; última lectura: {summary}',

    // --- a memory reading in words (src/health.ts memorySummary) --------------------------------
    'summary.unknown': 'memoria desconocida',
    'summary.pressureLevel': 'presión de memoria {level}',
    'summary.pressure': 'presión de memoria {pct}%',
    'summary.memory': 'memoria {pct}%',
    'summary.pressureOf': 'presión de memoria {pct}%, {total} GB en total',
    'summary.memoryOf': 'memoria {pct}% de {total} GB',
    'summary.used': '{used} de {total} GB en uso',
    'summary.swap': 'intercambio {gb} GB',

    // --- status bar (src/status-bar.ts) ---------------------------------------------------------
    'status.cpu': 'CPU {pct}',
    'status.gpu': 'GPU {pct}',
    'status.cpuEstimate': 'CPU ~{pct} (estimación)',
    'status.memUnavailable': 'memoria no disponible',
    'status.mem': 'mem. {pct}',
    'status.ramUsed': 'RAM {pct} en uso ({used}/{total} GB)',
    'status.swap': ' · intercambio {gb} GB',
    'status.pressureLevel': ' · presión de memoria {level}',
    'status.pressure': 'presión de memoria {pct}',
    'status.levelWhy': '{level} ({why})',
    'status.named': '{name}: {what}',
    'status.hosts': { one: '{count} máquina', many: '{count} máquinas', other: '{count} máquinas' },
    'status.hostsOf': { one: '{on} de {count} máquina', many: '{on} de {count} máquinas', other: '{on} de {count} máquinas' },
    'status.more': { one: '{count} máquina más', many: '{count} máquinas más', other: '{count} máquinas más' },
    'status.moreInTrouble': ' ({count} con problemas)',
    'status.moreWrong': ' · {count} más',
    'status.lineNow': ' · ahora {figures}',
    'status.lineLost': '{name}: {what} · última lectura: {summary}{now}',
    'status.lineState': '{name}: {state}',

    // --- memory alerts (src/alerts.ts) ----------------------------------------------------------
    'alert.someMachine': 'Una máquina emparejada',
    'alert.title': '{name}: {headline}',
    'alert.staleTitle': '{name}: lecturas detenidas',
    'alert.goneTitle': '{name} dejó de responder',
    'alert.staleWhy': ' Orca sigue conectado a ella, pero las lecturas de FleetStats dejaron de llegar.',
    'alert.lostBody': 'Última lectura: {summary}.{why}',
    'alert.lostBodyAgo': 'Última lectura, hace {ago}: {summary}.{why}',
    'alert.testTitle': 'Alerta de prueba: no pasa nada',
    'alert.testBody': 'Ejecutaste «FleetStats: Send a test alert». Si puedes leer esto, las alertas de memoria de FleetStats te llegan en este equipo.{off}',
    'alert.testOff': ' Las alertas de memoria están desactivadas en los ajustes de FleetStats, así que las reales no se muestran.',
    'alert.memoryLevel': '{level} por la memoria',
    'alert.pressureNumbers': 'Presión de memoria {pct}%, {total} GB de RAM',
    'alert.memoryNumbers': 'Memoria {pct}% de {total} GB',
    'alert.still': 'Sigue en estado crítico. ',
    'alert.late': ' (lectura de hace {ago})',
    'alert.sentence': '{text}.',
    'alert.why': 'Memoria ({level}): {why}.',

    // --- an alert of a disk (src/disk-alerts.ts) -------------------------------------------------
    'alert.disk': 'Su disco está casi lleno: quedan {free} de {total}',
    'alert.otherDisk': 'Uno de sus discos está casi lleno: quedan {free} de {total}',

    // --- the Orca CLI (src/cli.ts, src/poller.ts) -------------------------------------------------
    'cli.notSent': 'Sus lecturas no se pudieron enviar a este panel',
    'cli.timedOut': '{command} superó el tiempo de espera',
    'cli.tooLarge': 'La CLI de Orca superó el límite de salida',
    'cli.reportedError': 'La CLI de Orca informó de un error',
    'cli.noJson': 'La CLI de Orca no devolvió JSON',
    'cli.missing': 'No se encontró la CLI de Orca',
    'cli.unexpectedAnswer': 'Respuesta de diagnóstico inesperada'
  }
}
