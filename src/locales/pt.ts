// Portuguese (Brazilian, as Orca's own Portuguese is). Keys as in en.ts; any key left out shows in English.
export default {
  id: 'pt',
  strings: {
    // --- shared ---------------------------------------------------------------------------------
    'punct.semicolon': '; ',
    'punct.comma': ', ',
    'punct.sentence': ' ',
    'level.ok': 'ok',
    'level.busy': 'sob carga',
    'level.strained': 'em sobrecarga',
    'level.critical': 'em nível crítico',
    'level.unknown': 'desconhecido',
    'pressure.normal': 'normal',
    'pressure.warning': 'elevada',
    'pressure.critical': 'crítica',
    'state.connecting': 'conectando',
    'state.online': 'online',
    'state.offline': 'offline',
    'lost.stale': 'leituras interrompidas',
    'lost.gone': 'parou de responder',
    'unit.seconds': '{n} s',
    'unit.minutes': '{n} min',
    'unit.hours': '{n} h',

    // --- health reasons (src/health.ts, src/merge.ts) -------------------------------------------
    'reason.cpu': 'CPU {pct}% ≥ {at}%',
    'reason.memory': 'memória {pct}% ≥ {at}%',
    'reason.pressure': 'pressão de memória {pct}% ≥ {at}%',
    'reason.macPressure': 'macOS: pressão de memória {level}',
    'reason.macPressureLeft': 'macOS: pressão de memória {level}, {left}% disponível',
    'reason.ram': 'RAM {pct}% usada ({used} de {total} GB) ≥ {at}%',
    'reason.swap': 'enviando {rate} MB/s para o swap por 30 s, com {swap} GB de swap em uso (≥ {quarter} GB, um quarto da RAM)',
    'reason.lost': '{what}; última leitura: {summary}',

    // --- a memory reading in words (src/health.ts memorySummary) --------------------------------
    'summary.unknown': 'memória desconhecida',
    'summary.pressureLevel': 'pressão de memória {level}',
    'summary.pressure': 'pressão de memória {pct}%',
    'summary.memory': 'memória {pct}%',
    'summary.pressureOf': 'pressão de memória {pct}% de {total} GB',
    'summary.memoryOf': 'memória {pct}% de {total} GB',
    'summary.used': '{used} de {total} GB em uso',
    'summary.swap': 'swap {gb} GB',

    // --- status bar (src/status-bar.ts) ---------------------------------------------------------
    'status.cpu': 'CPU {pct}',
    'status.gpu': 'GPU {pct}',
    'status.cpuEstimate': 'CPU ~{pct} (estimativa)',
    'status.memUnavailable': 'memória indisponível',
    'status.mem': 'mem {pct}',
    'status.ramUsed': 'RAM {pct} usada ({used}/{total} GB)',
    'status.swap': ' · swap {gb} GB',
    'status.pressureLevel': ' · pressão de memória {level}',
    'status.pressure': 'pressão de memória {pct}',
    'status.levelWhy': '{level} ({why})',
    'status.named': '{name}: {what}',
    'status.hosts': { one: '{count} máquina', many: '{count} máquinas', other: '{count} máquinas' },
    'status.hostsOf': { one: '{on} de {count} máquina', many: '{on} de {count} máquinas', other: '{on} de {count} máquinas' },
    'status.more': { one: 'mais {count} máquina', many: 'mais {count} máquinas', other: 'mais {count} máquinas' },
    'status.moreInTrouble': ' ({count} com problemas)',
    'status.moreWrong': ' · mais {count}',
    'status.lineNow': ' · agora {figures}',
    'status.lineLost': '{name}: {what} · última leitura: {summary}{now}',
    'status.lineState': '{name}: {state}',

    // --- memory alerts (src/alerts.ts) ----------------------------------------------------------
    'alert.someMachine': 'Uma máquina pareada',
    'alert.title': '{name}: {headline}',
    'alert.staleTitle': '{name}: leituras interrompidas',
    'alert.goneTitle': '{name} parou de responder',
    'alert.staleWhy': ' O Orca ainda consegue acessá-la, mas as leituras do FleetStats dela pararam de chegar.',
    'alert.lostBody': 'Última leitura: {summary}.{why}',
    'alert.lostBodyAgo': 'Última leitura, há {ago}: {summary}.{why}',
    'alert.testTitle': 'Alerta de teste: não há nada de errado',
    'alert.testBody': 'Você executou “FleetStats: Send a test alert”. Se você está lendo isto, os alertas de memória do FleetStats chegam até você neste computador.{off}',
    'alert.testOff': ' Os alertas de memória estão desativados nas configurações do FleetStats, então os alertas reais não são exibidos.',
    'alert.memoryLevel': 'memória {level}',
    'alert.pressureNumbers': 'Pressão de memória {pct}%, {total} GB de RAM',
    'alert.memoryNumbers': 'Memória {pct}% de {total} GB',
    'alert.still': 'Ainda em nível crítico. ',
    'alert.late': ' (lida há {ago})',
    'alert.sentence': '{text}.',
    'alert.why': 'Memória {level}: {why}.',

    // --- an alert of a disk (src/disk-alerts.ts) -------------------------------------------------
    'alert.disk': 'O disco está quase cheio: {free} livres de {total}',
    'alert.otherDisk': 'Um dos discos está quase cheio: {free} livres de {total}',

    // --- the Orca CLI (src/cli.ts, src/poller.ts) -------------------------------------------------
    'cli.notSent': 'Não foi possível enviar as leituras desta máquina para este painel',
    'cli.timedOut': '{command} excedeu o tempo limite',
    'cli.tooLarge': 'A CLI do Orca ultrapassou o limite de saída',
    'cli.reportedError': 'A CLI do Orca relatou um erro',
    'cli.noJson': 'A CLI do Orca não retornou JSON',
    'cli.missing': 'CLI do Orca não encontrada',
    'cli.unexpectedAnswer': 'Resposta de diagnóstico inesperada'
  }
}
