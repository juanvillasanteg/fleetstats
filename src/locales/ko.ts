// Korean. Keys as in en.ts; any key left out shows in English.
export default {
  id: 'ko',
  strings: {
    // --- shared ---------------------------------------------------------------------------------
    'punct.semicolon': '; ',
    'punct.comma': ', ',
    'punct.sentence': ' ',
    'level.ok': '정상',
    'level.busy': '바쁨',
    'level.strained': '과부하',
    'level.critical': '위험',
    'level.unknown': '알 수 없음',
    'pressure.normal': '정상',
    'pressure.warning': '경고',
    'pressure.critical': '위험',
    'state.connecting': '연결 중',
    'state.online': '온라인',
    'state.offline': '오프라인',
    'lost.stale': '측정값 끊김',
    'lost.gone': '응답 없음',
    'unit.seconds': '{n}초',
    'unit.minutes': '{n}분',
    'unit.hours': '{n}시간',

    // --- health reasons (src/health.ts, src/merge.ts) -------------------------------------------
    'reason.cpu': 'CPU {pct}% ≥ {at}%',
    'reason.memory': '메모리 {pct}% ≥ {at}%',
    'reason.pressure': '메모리 압력 {pct}% ≥ {at}%',
    'reason.macPressure': 'macOS 메모리 압력 {level}',
    'reason.macPressureLeft': 'macOS 메모리 압력 {level}, {left}% 사용 가능',
    'reason.ram': 'RAM {pct}% 사용 ({total} GB 중 {used} GB) ≥ {at}%',
    'reason.swap': '30초 동안 {rate} MB/s로 스왑 아웃, 스왑 {swap} GB 사용 중 (≥ {quarter} GB, RAM의 4분의 1)',
    'reason.lost': '{what}; 마지막 측정값: {summary}',

    // --- a memory reading in words (src/health.ts memorySummary) --------------------------------
    'summary.unknown': '메모리 알 수 없음',
    'summary.pressureLevel': '메모리 압력 {level}',
    'summary.pressure': '메모리 압력 {pct}%',
    'summary.memory': '메모리 {pct}%',
    'summary.pressureOf': '메모리 압력 {pct}% (전체 {total} GB)',
    'summary.memoryOf': '메모리 {pct}% (전체 {total} GB)',
    'summary.used': '{total} GB 중 {used} GB 사용',
    'summary.swap': '스왑 {gb} GB',

    // --- status bar (src/status-bar.ts) ---------------------------------------------------------
    'status.cpu': 'CPU {pct}',
    'status.gpu': 'GPU {pct}',
    'status.cpuEstimate': 'CPU ~{pct} (추정)',
    'status.memUnavailable': '메모리 정보 없음',
    'status.mem': '메모리 {pct}',
    'status.ramUsed': 'RAM {pct} 사용 ({used}/{total} GB)',
    'status.swap': ' · 스왑 {gb} GB',
    'status.pressureLevel': ' · 메모리 압력 {level}',
    'status.pressure': '메모리 압력 {pct}',
    'status.levelWhy': '{level} ({why})',
    'status.named': '{name} {what}',
    'status.hosts': { other: '머신 {count}대' },
    'status.hostsOf': { other: '머신 {on}/{count}대' },
    'status.more': { other: '그 외 머신 {count}대' },
    'status.moreInTrouble': ' (그중 {count}대에 문제 있음)',
    'status.moreWrong': ' · 그 외 {count}대',
    'status.lineNow': ' · 현재 {figures}',
    'status.lineLost': '{name}: {what} · 마지막 측정값: {summary}{now}',
    'status.lineState': '{name}: {state}',

    // --- memory alerts (src/alerts.ts) ----------------------------------------------------------
    'alert.someMachine': '페어링된 머신',
    'alert.title': '{name}: {headline}',
    'alert.staleTitle': '{name}: 측정값 끊김',
    'alert.goneTitle': '{name} 응답 없음',
    'alert.staleWhy': ' Orca에서는 여전히 연결되지만, FleetStats 측정값이 더 이상 들어오지 않습니다.',
    'alert.lostBody': '마지막 측정값: {summary}.{why}',
    'alert.lostBodyAgo': '마지막 측정값({ago} 전): {summary}.{why}',
    'alert.testTitle': '테스트 알림: 문제 없음',
    'alert.testBody': '“FleetStats: Send a test alert” 명령을 실행했습니다. 이 메시지가 보이면 FleetStats의 메모리 알림이 이 컴퓨터에 전달됩니다.{off}',
    'alert.testOff': ' FleetStats 설정에서 메모리 알림이 꺼져 있어 실제 알림은 표시되지 않습니다.',
    'alert.memoryLevel': '메모리 {level}',
    'alert.pressureNumbers': '메모리 압력 {pct}%, RAM {total} GB',
    'alert.memoryNumbers': '메모리 {pct}% (전체 {total} GB)',
    'alert.still': '여전히 위험 상태입니다. ',
    'alert.late': ' ({ago} 전 측정)',
    'alert.sentence': '{text}.',
    'alert.why': '메모리 {level}: {why}.',

    // --- an alert of a disk (src/disk-alerts.ts) -------------------------------------------------
    'alert.disk': '디스크가 거의 가득 찼습니다: 전체 {total} 중 {free} 남음',
    'alert.otherDisk': '디스크 중 하나가 거의 가득 찼습니다: 전체 {total} 중 {free} 남음',

    // --- the Orca CLI (src/cli.ts, src/poller.ts) -------------------------------------------------
    'cli.notSent': '측정값을 이 패널로 보낼 수 없습니다',
    'cli.timedOut': '{command} 시간 초과',
    'cli.tooLarge': 'Orca CLI 출력이 한도를 넘었습니다',
    'cli.reportedError': 'Orca CLI가 오류를 보고했습니다',
    'cli.noJson': 'Orca CLI가 JSON을 출력하지 않았습니다',
    'cli.missing': 'Orca CLI를 찾을 수 없습니다',
    'cli.unexpectedAnswer': '예상하지 못한 진단 응답'
  }
}
