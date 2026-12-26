// What a program is for, by its name: only for the names listed here, as each system gives them (on
// Windows without `.exe`, on Linux the file's name). A wrong icon is worse than none, so a name that is
// only like one of these is not it, and gets the one of any program.

const NAMES = {
  browser: 'chrome, google chrome, chromium, chromium-browser, firefox, firefox-bin, firefox-esr, msedge, microsoft edge, safari, brave, brave browser, opera, vivaldi, vivaldi-bin, arc, librewolf',
  editor: 'code, code-insiders, visual studio code, cursor, devenv, idea, idea64, intellij idea, pycharm, pycharm64, webstorm, webstorm64, rider64, goland64, clion64, studio64, android studio, xcode, zed, zed-editor, sublime_text, sublime text, notepad++, vim, nvim, emacs, nano',
  runtime: 'python, pythonw, node, deno, bun, java, javaw, ruby, perl, php, php-fpm, dotnet, beam.smp, erl, lua, julia',
  compiler: 'rustc, cargo, cc1, cc1plus, gcc, g++, clang, clang++, cl, ld, ld.lld, lld, lld-link, collect2, swiftc, swift-frontend, javac, kotlinc, ghc, zig, tsc, esbuild, msbuild, make, cmake, ninja, bazel, gradle, go',
  database: 'postgres, mysqld, mariadbd, mongod, redis-server, valkey-server, memcached, sqlservr, clickhouse, clickhouse-server, influxd, etcd, cockroach',
  container: 'docker, dockerd, docker desktop, docker-proxy, com.docker.backend, containerd, containerd-shim, containerd-shim-runc-v2, podman, conmon, runc, crun, kubelet, kube-apiserver, kube-proxy, kube-scheduler, kube-controller-manager, k3s, k3s-server, k3s-agent',
  terminal: 'bash, zsh, sh, dash, fish, pwsh, powershell, cmd, conhost, openconsole, tmux, tmux: server, tmux: client, windowsterminal, terminal, iterm2, alacritty, kitty, wezterm-gui, ghostty, konsole, gnome-terminal-server',
  server: 'nginx, httpd, apache2, caddy, sshd, sshd-session, haproxy, traefik, envoy',
  chat: 'teams, ms-teams, microsoft teams, slack, discord, zoom, zoom.us, telegram, telegram-desktop, whatsapp, messages, signal, signal-desktop, element-desktop, skype',
  mail: 'mail, outlook, olk, microsoft outlook, thunderbird, thunderbird-bin',
  media: 'music, tv, podcasts, spotify, vlc, mpv, obs, obs64, ffmpeg, quicktime player',
  security: 'msmpeng, mpdefendercoreservice, nissrv, securityhealthservice, xprotectservice, clamd, clamscan, freshclam, falcon-sensor',
  machine: 'vmmem, vmmemwsl, wslservice, vmware-vmx, virtualboxvm, vboxheadless, qemu-system-x86_64, qemu-system-aarch64, prl_vm_app, com.apple.virtualization.virtualmachine',
  files: 'explorer, finder, nautilus, thunar, nemo',
  search: 'searchhost, searchindexer, searchapp, spotlight, mds, mds_stores, mdworker, mdworker_shared, tracker-miner-fs-3, baloo_file',
  desktop: 'windowserver, dwm, xorg, xwayland, gnome-shell, kwin_x11, kwin_wayland, plasmashell, sway, hyprland, weston',
  system: 'system, secure system, registry, memory compression, svchost, services, lsass, csrss, smss, wininit, winlogon, runtimebroker, dllhost, wmiprvse, taskhostw, sihost, fontdrvhost, ctfmon, spoolsv, kernel_task, launchd, logd, systemd, systemd-journald, systemd-logind, systemd-udevd, systemd-resolved, systemd-networkd, systemd-timesyncd, systemd-oomd, init, dbus-daemon, dbus-broker, cron, crond, rsyslogd'
} as const
export type Kind = keyof typeof NAMES | 'program'

const KINDS: ReadonlyMap<string, Kind> = new Map(Object.entries(NAMES).flatMap(([kind, names]) => names.split(', ').map((name) => [name, kind as Kind])))

/** A Mac gives 16 letters of a name, and Linux 15 of what somebody else runs. */
const CUTS = [16, 15]
/** The names above that are longer, as they come then. */
const CUT: ReadonlyMap<string, Kind> = new Map(CUTS.flatMap((most) => [...KINDS].filter(([name]) => name.length > most).map(([name, kind]) => [name.slice(0, most).trim(), kind])))

/** "Google Chrome Helper (Renderer)" is of Google Chrome, also when it comes as "Google Chrome He", and
 *  python3.12 is Python. */
export function kindOf(name: string): Kind {
  const whole = name.toLowerCase()
  const cut = CUTS.includes(whole.length)
  const plain = whole.replace(cut ? / h(?:e(?:l(?:p(?:e(?:r(?: \(?.*)?)?)?)?)?)?$/ : / helper(?: \([^)]*\))?$/, '')
  return KINDS.get(plain) ?? CUT.get(plain) ?? KINDS.get(plain.replace(/-?\d+(?:\.\d+)*$/, '')) ?? 'program'
}
