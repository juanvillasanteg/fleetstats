// Turkish. Keys as in en.ts; any key left out shows in English.
export default {
  id: 'tr',
  strings: {
    // --- shared ---------------------------------------------------------------------------------
    'punct.semicolon': '; ',
    'punct.comma': ', ',
    'punct.sentence': ' ',
    'level.ok': 'iyi',
    'level.busy': 'yoğun',
    'level.strained': 'zorlanıyor',
    'level.critical': 'kritik',
    'level.unknown': 'bilinmiyor',
    'pressure.normal': 'normal',
    'pressure.warning': 'uyarı',
    'pressure.critical': 'kritik',
    'state.connecting': 'bağlanıyor',
    'state.online': 'çevrimiçi',
    'state.offline': 'çevrimdışı',
    'lost.stale': 'ölçümler kesildi',
    'lost.gone': 'yanıt vermiyor',
    'unit.seconds': '{n} sn',
    'unit.minutes': '{n} dk',
    'unit.hours': '{n} sa',

    // --- health reasons (src/health.ts, src/merge.ts) -------------------------------------------
    'reason.cpu': 'CPU {pct}% ≥ {at}%',
    'reason.memory': 'bellek {pct}% ≥ {at}%',
    'reason.pressure': 'bellek baskısı {pct}% ≥ {at}%',
    'reason.macPressure': 'macOS bellek baskısı: {level}',
    'reason.macPressureLeft': 'macOS bellek baskısı: {level}, {left}% kullanılabilir',
    'reason.ram': 'RAM {pct}% kullanımda ({used}/{total} GB) ≥ {at}%',
    'reason.swap': '30 sn boyunca {rate} MB/s takasa yazılıyor ve {swap} GB takas kullanımda (≥ {quarter} GB, RAM’in dörtte biri)',
    'reason.lost': '{what}; son ölçüm: {summary}',

    // --- a memory reading in words (src/health.ts memorySummary) --------------------------------
    'summary.unknown': 'bellek bilinmiyor',
    'summary.pressureLevel': 'bellek baskısı: {level}',
    'summary.pressure': 'bellek baskısı {pct}%',
    'summary.memory': 'bellek {pct}%',
    'summary.pressureOf': 'bellek baskısı {pct}%, toplam {total} GB',
    'summary.memoryOf': 'bellek {pct}%, toplam {total} GB',
    'summary.used': '{used}/{total} GB kullanımda',
    'summary.swap': 'takas {gb} GB',

    // --- status bar (src/status-bar.ts) ---------------------------------------------------------
    'status.cpu': 'CPU {pct}',
    'status.gpu': 'GPU {pct}',
    'status.cpuEstimate': 'CPU ~{pct} (tahmini)',
    'status.memUnavailable': 'bellek kullanılamıyor',
    'status.mem': 'bellek {pct}',
    'status.ramUsed': 'RAM {pct} kullanımda ({used}/{total} GB)',
    'status.swap': ' · takas {gb} GB',
    'status.pressureLevel': ' · bellek baskısı: {level}',
    'status.pressure': 'bellek baskısı {pct}',
    'status.levelWhy': '{level} ({why})',
    'status.named': '{name}: {what}',
    'status.hosts': { one: '{count} makine', other: '{count} makine' },
    'status.hostsOf': { one: '{on}/{count} makine', other: '{on}/{count} makine' },
    'status.more': { one: '{count} makine daha', other: '{count} makine daha' },
    'status.moreInTrouble': ' ({count} tanesi sorunlu)',
    'status.moreWrong': ' · {count} makine daha',
    'status.lineNow': ' · şu an {figures}',
    'status.lineLost': '{name}: {what} · son ölçüm: {summary}{now}',
    'status.lineState': '{name}: {state}',

    // --- memory alerts (src/alerts.ts) ----------------------------------------------------------
    'alert.someMachine': 'Eşleştirilmiş bir makine',
    'alert.title': '{name}: {headline}',
    'alert.staleTitle': '{name}: ölçümler kesildi',
    'alert.goneTitle': '{name} yanıt vermiyor',
    'alert.staleWhy': ' Orca hâlâ ona ulaşıyor, ancak oradaki FleetStats ölçümleri artık gelmiyor.',
    'alert.lostBody': 'Son ölçüm: {summary}.{why}',
    'alert.lostBodyAgo': 'Son ölçüm ({ago} önce): {summary}.{why}',
    'alert.testTitle': 'Test uyarısı: sorun yok',
    'alert.testBody': '“FleetStats: Send a test alert” komutunu çalıştırdınız. Bunu okuyabiliyorsanız FleetStats’ın bellek uyarıları bu bilgisayarda size ulaşıyor.{off}',
    'alert.testOff': ' Bellek uyarıları FleetStats ayarlarında kapalı olduğundan gerçek uyarılar gösterilmez.',
    'alert.memoryLevel': 'bellek {level}',
    'alert.pressureNumbers': 'Bellek baskısı {pct}%, {total} GB RAM',
    'alert.memoryNumbers': 'Bellek {pct}%, toplam {total} GB',
    'alert.still': 'Hâlâ kritik. ',
    'alert.late': ' ({ago} önce okundu)',
    'alert.sentence': '{text}.',
    'alert.why': 'Bellek {level}: {why}.',

    // --- an alert of a disk (src/disk-alerts.ts) -------------------------------------------------
    'alert.disk': 'Diski neredeyse dolu: {free} boş, toplam {total}',
    'alert.otherDisk': 'Disklerinden biri neredeyse dolu: {free} boş, toplam {total}',

    // --- the Orca CLI (src/cli.ts, src/poller.ts) -------------------------------------------------
    'cli.notSent': 'Ölçümleri bu panele gönderilemedi',
    'cli.timedOut': '{command} zaman aşımına uğradı',
    'cli.tooLarge': 'Orca CLI çıktısı sınırı aştı',
    'cli.reportedError': 'Orca CLI bir hata bildirdi',
    'cli.noJson': 'Orca CLI JSON döndürmedi',
    'cli.missing': 'Orca CLI bulunamadı',
    'cli.unexpectedAnswer': 'Beklenmeyen tanılama yanıtı'
  }
}
