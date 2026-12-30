// What a host is sent over SSH: plain `sh`, run from memory, so nothing is copied to the host and
// nothing is left there. It only reads. Everything it says is raw text, understood on this side by
// the readers this computer uses for itself (src/ssh-host.ts).
//
// The conversation, over one connection kept open (src/ssh.ts):
//
//   1. `ssh` runs FIRST_COMMAND, which reads one line and runs it: greeting().
//   2. That says what the system is, as if it had been asked, and takes a script: linuxScript() or
//      MAC_SCRIPT.
//   3. The script waits. Each line it is sent is one question, and each answer is raw text and a
//      closing line, `<mark> <status>`. Questions can be sent ahead: they are answered in order.
//      `ping` has nothing for an answer: how long that takes is what the network does.
//
// The mark is random for each connection, so that nothing a host reads (the name of a process,
// say) can pass for the end of an answer. Nor is it ever an argument of a program, which every user
// of the host can see: the programs that need it find it in their environment.
//
// A helper is kept running beside the script where a question needs a program that is slow to
// start: PowerShell in WSL, for what only its Windows knows, and `osascript` on a Mac, for the
// processor's cores and what else no program of macOS says. It is asked with `helper <question>`. It answers when
// it can, in the middle of anything else, and so does `top` on a Mac, so what they say comes in a frame:
// \001<mark> <text>\002. A frame is short enough (512 bytes) for the system to write it whole.
//
// That PowerShell comes and goes as it is told (`windows on`, `windows off`), and says when it has ended: a WSL
// whose Windows is read too gets that from another, on a connection that is only for it (windowsScript,
// src/ssh-windows.ts), and ends its own once that one answers. It is told to end and has time to: killing the program of WSL
// that stands for it here can leave a core of that Windows busy for good, when it was just starting (microsoft/WSL#41173, up
// to 2.7.14), and two threads waiting, when nobody was hearing what it said.
//
// It ends when the connection does. A connection that is cut can leave the host waiting for good,
// so it also ends by itself STAY_SECONDS after it was last told to `stay`.
//
// A WSL of the computer that reads it has the same conversation, over `wsl.exe` (src/wsl.ts), and a script of its own
// (guestScript): it starts no PowerShell, and says what it takes to know when to leave (src/wsl-reader.ts).
//
// Cost: a question and most files are read by the shell itself, which starts nothing. On Linux a
// reading starts one `grep`, and a list of processes two and an `awk`, and an `ls` and an `awk`
// more when there are new ones. BusyBox, whose `ls` cannot write every name in one line, starts a
// `readlink` for each of those besides: all of them the first time. On a Mac a reading
// starts `vm_stat`, `sysctl` and `netstat`, as it does on this computer when it is one. What a host is
// (src/about.ts) is asked once, and its addresses (src/addresses.ts) only while the panel shows them.
//
// It has to run in dash, bash (3.2 too), zsh, BusyBox and ksh, so it has only what they all do.
// Questions are read from file 6, so that no program can take one for itself.
import { DEVICE_TREE_MODEL_PATH, DMI_FILES, OS_RELEASE_PATHS, SYS_DMI_PATH, UDEV_MEMORY_ARGS } from './linux-about.ts'
import { BASE_PATHS, BATTERY_FILES, CPU_CHIPS, DISK_FS, GPU_CHIPS, PIECE, WSL_HOST_TEMP_ARGS, WSL_LIB_PATH, WSL_POWERSHELL_PATH } from './linux-system.ts'
import { macModulesFunction, macNameFunction } from './mac-about.ts'
import { macBatteryFunction, macGpuFunction, macTempFunction, OSASCRIPT_PATH, VIEW } from './mac-system.ts'
import { TOP_ARGS, TOP_PATH } from './processes.ts'
import { PID_SPACE_PATH } from './wsl-id.ts'

/** Takes the first line that comes and runs it: greeting(). */
const READ_FIRST = 'read -r s; eval "$s"'

/** What `ssh` is asked to run. The host gives it to the person's own shell, whichever it is, so
 *  it has nothing that shells read in different ways.
 *
 *  `env -i`: with nothing of the environment there. `ssh` sends the language of this computer, and
 *  `ps` would write its dates in it; and the person's own files may set options for `grep`, or
 *  have a function of theirs by the name of a program. */
export const FIRST_COMMAND = `exec /usr/bin/env -i /bin/sh -c '${READ_FIRST}'`

/** What a session of `wsl.exe` does once nothing more can come. When this side ends all of a sudden, `wsl.exe` ends with
 *  it. Had its program ended in that same moment, WSL could wait for good to be told that this was heard (seen in 2.7, one
 *  time in some hundred), with a `wslhost.exe` that keeps the WSL on. A moment later it has seen that nobody is there, and ends
 *  it all by itself. */
const LINGER = 'sleep 1'
/** The same as FIRST_COMMAND, for `wsl.exe`, which starts it with no shell before. */
export const FIRST_ARGS = ['/usr/bin/env', '-i', '/bin/sh', '-c', `${READ_FIRST}; ${LINGER}`] as const

/** How long a host waits without being told to stay before it ends by itself, and how often what
 *  counts that time looks whether the script is still there. */
export const STAY_SECONDS = 300
export const CHECK_SECONDS = 30
const CHECKS = STAY_SECONDS / CHECK_SECONDS
/** How long PowerShell has to end once it is told to, before it is killed. */
export const LAST_SECONDS = 10

/** Where the programs are. The last is NixOS's. */
const PROGRAMS_PATH = '/usr/bin:/bin:/usr/sbin:/sbin:/run/current-system/sw/bin'

/** The first line: says the system, then runs what comes, up to a line with only the mark, which
 *  that finds in `N`. If the connection is cut on the way, nothing of it is run. */
export function greeting(mark: string): string {
  return [
    `N=${mark}`,
    `PATH=${PROGRAMS_PATH}`,
    'n=$(printf "\\nx")',
    'n=${n%x}',
    'printf "\\n%s hello %s\\n\\n%s 0\\n" "$N" "$(uname -snrm)" "$N"',
    's=',
    'while IFS= read -r l; do [ "$l" = "$N" ] && { eval "$s"; exit; }; s=$s$l$n; done'
  ].join('; ')
}

/** `text` as one word of `sh`. */
export function quoted(text: string): string {
  return `'${text.replaceAll("'", `'\\''`)}'`
}

/**
 * What all the scripts share: `before` makes ready, `answers` are the questions each system has, and
 * `around` starts it.
 *
 * What is given to `kill` is a process this script started, or itself, always in quotes: with nothing in it `kill` does
 * nothing, and never reads anything else as a number. Each name is emptied at the start, but `old`, which is what `dog`
 * was. `$!` is nobody's name: it is ended only where it is known to be a `sleep` of what counts the time.
 *
 * What counts the time (`stay`) ends `top` too, and PowerShell: the bash of a Mac does not hear that it has to end
 * while it waits for a question, and is then ended without a chance to do it.
 *
 * It can be told to end at any moment, and more than once, and leaves nothing even so:
 *   - It hears that only while it waits, for a question or for a program (`hear`), when it knows what it has running.
 *     Told while it is `busy`, it takes note and ends as soon as it waits.
 *   - Once it is ending (`quit`) it hears no more, or it would stop there with the rest still to be ended.
 *   - A process that has just started has no trap of its own yet, and what the script would hear is lost on it: in dash
 *     and BusyBox, more often than not. So the script goes on only once what counts the time hears, and tells the rest
 *     with -9. One that missed it would end the script when its own time came, however often that was told to stay.
 */
function script(before: string, answers: string, around: string): string {
  return `
exec 2>/dev/null 3>&1 6<&0 </dev/null
unset IFS
# For what it starts too.
export PATH=${PROGRAMS_PATH}
s= me= job= dog= top= told= busy=1
${before.trim()}
answered() { printf '\\n%s %s\\n' "$N" $?; }
stay() {
  old=$dog
  # The script waits here until that closes what it writes to, which it does once it hears. In ksh only if this is a process
  # of its own, and a limit makes it be.
  dog=$(
    ulimit -c 0
    (
      # Until it has a \`sleep\`, that is something of the script or, in zsh, 0, which is all of them. The \`sleep\` is waited
      # for, or it would be left as a dead process in a container where nobody takes care of those.
      was=$!
      trap '[ "$!" = "$was" ] || { kill -9 "$!"; wait "$!"; }; exit' TERM
      # But for 8, which is what PowerShell says.
      exec >/dev/null 3>&- 4>&- 5>&- 6<&- 7>&-
      i=0
      while kill -0 "$me"; do
        # Some shells miss one that comes just as they begin to wait, so it is told more than once.
        if [ $i -lt ${CHECKS} ]; then sleep ${CHECK_SECONDS} &
        elif [ $i -lt ${CHECKS + 10} ]; then kill "$me"; sleep 1 &
        else kill -9 "$me"; break; fi
        wait "$!"
        i=$((i + 1))
      done
      over
      leave
    ) &
    echo "$!"
  )
  # Where no other can be started it ends, or it would go on with nobody to count its time.
  [ "$dog" ] || { dog=$old old= told=1; }
  [ "$old" ] && kill "$old"
}
hear() { busy=; [ -z "$told" ] || quit; }
quit() { told=1; [ "$busy" ] || { trap '' TERM HUP; kill "$dog"; over; leave; exit; }; }
over() { kill -9 "$top"; kill -9 "$job"; }
# What a script that starts PowerShell does with it at the end, and before each question.
leave() { :; }
look() { :; }
serve() {
  me=$(exec /bin/sh -c 'echo $PPID')
  trap '' PIPE
  trap quit TERM HUP
  stay
  while hear; IFS= read -r q <&6; do
    busy=1
    look
    case $q in
      stay) stay ;;
      ping) ;;
      'helper '*) printf '%s\\n' "\${q#helper }" >&4 ;;
${answers.trimEnd()}
      *) false ;;
    esac
    answered
  done
  quit
}
${around.trim()}
`
}

/** For a script that is asked to run programs, which the one for the Windows of a WSL is not. `run` is for what can hang: it
 *  starts it apart, so that it can be ended with the script. */
const RUN = 'run() { "$@" 3>&- 4>&- 5>&- 6<&- 8<&- & job=$!; hear; wait "$job"; set -- $?; busy=1 job=; return $1; }'
const RUN_ANSWERS = `
      'df '*) run df -Pk "\${q#df }" ;;
      /*) set -f; set -- $q; set +f; run "$@" ;;`

/** What a helper or `top` says, a line of it in each frame, and when there will be no more. */
const FRAME = `printf '\\001%s %s\\002' "$N"`
const GONE = `${FRAME} gone >&3`

/**
 * Has a script start the PowerShell of a WSL's Windows and end it, with what it is given: `windows on` and `windows
 * off`. It hears its questions through a pipe that the script holds both ends of (Linux lets the end that is missing be
 * opened through /proc), and what it says comes through another such pipe to who hands it on (`ear`): in frames, or as it
 * is when the connection is only for it (`alone`), because a shell reads it one letter at a time. Nobody else has the end
 * that is written to, so that one also knows when it has ended, and says so: `ended`, in a frame. Never PowerShell
 * straight to the connection: with one that takes nothing more it could not end.
 *
 * It says `none` where WSL cannot start it: Windows' disk is not at /mnt/c, or the programs of Windows are turned off. The
 * kernel has a list of what starts those of each kind, where one that is on has to be for what begins as they do (`4d5a`).
 * What it is called and what it runs is of each WSL: it is /tools/init in an old one.
 *
 * It is told to end by closing its input (`finish`), and nobody waits: another process hears what it still says until it
 * is over, and kills it if it is not in time (`last`). Only another PowerShell waits for that (`gone`), and the end of the script
 * (`leave`), where who hands on what it says may be stuck with a connection that takes nothing more. Once it is over the
 * script forgets which processes they were (`look`).
 */
const lent = (args: readonly string[], alone: boolean): string => `
ps= ear= end=
starts() {
  [ -x ${WSL_POWERSHELL_PATH} ] || return 1
  [ -e /proc/sys/fs/binfmt_misc/register ] || return 0
  ! grep -q '^disabled' /proc/sys/fs/binfmt_misc/status && grep -q '^enabled' /dev/null $(grep -l '^magic 4d5a' /proc/sys/fs/binfmt_misc/*)
}
start() {
  finish
  [ -z "$ps" ] || gone
  starts || { ${FRAME} none; return; }
  exec 4>/proc/self/fd/5 7>/proc/self/fd/8
  ${[WSL_POWERSHELL_PATH, ...args.map(quoted)].join(' ')} <&5 >&7 7>&- 3>&- 4>&- 5<&- 6<&- 8<&- & ps=$!
  ${alone
    // By another number, because some shells do not hand on what they have opened for themselves (mksh).
    ? `${FRAME} ended | cat /proc/self/fd/9 - 9<&8 >&3 3>&- 4>&- 5<&- 6<&- 7>&- 8<&-`
    : `{ exec 4>&- 5<&- 6<&- 7>&-; while IFS= read -r l <&8; do ${FRAME} "$l"; done; ${FRAME} ended; }`} & ear=$!
  exec 7>&-
  stay
}
finish() {
  [ "$ps" ] || return 0
  [ -z "$end" ] || return 0
  exec 4>&-
  last & end=$!
}
last() {
  cat <&8 >/dev/null &
  i=0
  # Until it is over, and not what it says: it can close that and go on. Not every \`sleep\` knows of less than a second.
  while kill -0 "$ps"; do
    [ $i -lt ${LAST_SECONDS * 10} ] || { kill -9 "$ps"; break; }
    if sleep 0.1; then i=$((i + 1)); else sleep 1; i=$((i + 10)); fi
  done
  wait "$!"
}
leave() {
  [ "$ps" ] || return 0
  kill -9 "$ear"
  finish
  wait "$end"
}
look() { [ -z "$ps" ] || kill -0 "$ear" || kill -0 "$ps" || gone; }
gone() {
  exec 4>&-
  hear
  # Either could hear what is of the next one.
  [ -z "$end" ] || wait "$end"
  wait "$ear"
  busy=1
  # What it was asked and did not hear is not for the next one.
  while read -r l <&5; do :; done
  ps= ear= end=
  stay
}
: | { exec 5<&0 </dev/null; : | { exec 8<&0 </dev/null >&3; serve; }; }
`
const LENT_ANSWERS = `
      'windows on') start ;;
      'windows off') finish ;;`

/** What our sessions in a WSL are called there, for them to know each other. */
export const SESSION_NAME = 'fleetstats'

/**
 * What a WSL of the computer that reads it is asked besides the rest:
 *   born     the first process of the WSL and for how long the computer has been on, which say since when it is on
 *   others   how many sessions there are in it that are not of FleetStats, or nothing, and fails, where it cannot be known
 *
 * WSL has a process for each session that Windows opened there (`Relay(<the one that it started>)`), and a file for each
 * of those by its number, where the programs of Windows can be started. That of this session is the parent of the script.
 * One of FleetStats is known by its name, which each takes at the start: two of them would else keep the WSL on for each
 * other for good. The shell itself reads it all, and starts nothing.
 */
const GUEST_ANSWERS = `
      born) show /proc/uptime /proc/1/stat ;;
      others)
        others=0 own=
        for f in /run/WSL/*_interop; do
          p=\${f##*/}; p=\${p%_interop}; v=
          read -r v <"/proc/$p/comm"
          case $v in Relay*) ;; *) continue ;; esac
          [ "$p" = "$PPID" ] && { own=1; continue; }
          p=\${v#Relay?}; v=
          read -r v <"/proc/\${p%?}/comm"
          [ "$v" = ${SESSION_NAME} ] || others=$((others + 1))
        done
        [ "$own" ] && echo "$others"
        ;;`

const either = (names: Iterable<string>): string => [...names].join('|')

/** The script for Linux, and for a WSL that starts the PowerShell of its Windows. */
export const linuxScript = (wsl: boolean): string => (wsl ? linux(true, LENT_ANSWERS, lent(WSL_HOST_TEMP_ARGS, false)) : linux(false, '', 'serve'))
/** The script for a WSL of the computer that reads it. Only the shell itself can give itself a name, and not all of them
 *  have a `printf` of their own. LINGER goes in a trap, because `serve` ends the script by itself, wherever it is cut. */
export const guestScript = (): string => linux(true, GUEST_ANSWERS, `echo -n ${SESSION_NAME} >"/proc/$$/comm"\ntrap '${LINGER}' EXIT\nserve`)

/**
 * What both have. What `grep` reads comes as `<path>:<line>`, and what the shell reads by
 * itself, the first line of each file, as `=<path><tab><text>`. Which of those may be read depends
 * on what others say: a GPU that is asleep is not asked for its load or its temperature, which
 * would wake it; nor a mouse for its battery, which may ask the mouse itself; nor a sensor that is
 * not the processor's or a GPU's, which may be a disk's. Every AMD GPU that is awake is asked each time,
 * because which one is the first is decided on this side.
 */
function linux(wsl: boolean, answers: string, around: string): string {
  return script(
    `
${RUN}
export LC_ALL=C
cd /proc
escaped=
ls -db / >/dev/null && escaped=1
show() { for f; do v=; read -r v <"$f"; [ "$v" ] && printf '=%s\\t%s\\n' "$f" "$v"; done; }
there() { for f; do [ -e "$f" ] && printf '=%s\\t\\n' "$f"; done; }
awake() { show "$1/power/runtime_status"; case $v in suspend*) false ;; esac; }
`,
    `${RUN_ANSWERS}
      now)
        grep -Ev '^(intr|softirq) ' /proc/stat /proc/meminfo /proc/loadavg /proc/uptime /proc/net/dev /proc/sys/kernel/random/boot_id
        ;;
      route) grep -E '^([^	]+	00000000	|0{32} 00 )' /proc/net/route /proc/net/ipv6_route ;;
      mounts)
        f=/proc/self/mountinfo
        [ -e $f ] || f=/proc/self/mounts
        there $f
        grep -E ' (${either(DISK_FS)}) ' $f /dev/null
        ;;
      disk) there /sys/block/*; grep -v ' loop[0-9]' /proc/diskstats /dev/null ;;
      gpu)
        for d in /sys/class/drm/card[0-9] /sys/class/drm/card[0-9][0-9]; do
          there "$d" "$d"/device/hwmon/hwmon*
          show "$d/device/device" "$d/device/mem_info_vram_total"
          awake "$d/device" && show "$d/device/gpu_busy_percent"
        done
        there /proc/driver/nvidia/version ${WSL_LIB_PATH}/nvidia-smi
        for d in /proc/driver/nvidia/gpus/*; do there "$d"; awake "/sys/bus/pci/devices/\${d##*/}"; done
        ;;
      temp)
        for d in /sys/class/hwmon/hwmon*; do
          show "$d/name"
          case $v in
            ${either(GPU_CHIPS)}|gpu*[-_]thermal) awake "$d/device" || continue ;;
            ${either(CPU_CHIPS)}|*[-_]thermal) ;;
            *) continue ;;
          esac
          show "$d"/temp*_label "$d"/temp*_input
        done
        for d in /sys/class/thermal/thermal_zone*; do
          show "$d/type"
          case $v in x86_pkg_temp|*[-_]thermal) show "$d/temp" ;; esac
        done
        ;;
      base) show ${BASE_PATHS.join(' ')} ;;
      battery)
        there /sys/class/power_supply
        for d in /sys/class/power_supply/*; do
          show "$d/type"
          [ "$v" = Battery ] || { show "$d/online"; continue; }
          show "$d/scope"
          [ "$v" = Device ] || show ${BATTERY_FILES.map((file) => `"$d/${file}"`).join(' ')}
        done
        ;;
      # Anyone can have a new line in the name of a process of theirs. What \`grep\` puts before each
      # line, the file it is from, says which go together. Not a thread of the kernel, nor what this
      # script itself is running. Two \`grep\`, because the names of both files of 50,000 processes do not
      # fit in one command; with \`exec\` the second is a child of this script, which is how it is left out.
      processes)
        { grep '' /dev/null [0-9]*/statm; exec grep '' /dev/null [0-9]*/stat; } | awk -v me="$me" -v dog="$dog" '
          function tell() {
            if (!match(text, /.*\\)/)) return
            split(substr(text, RLENGTH + 2), f, " ")
            if (f[2] == me || f[2] == dog || file + 0 == dog || (!f[21] && (file + 0 == 2 || f[2] == 2))) return
            print substr(text, 1, RLENGTH), f[1], f[2], f[12], f[13], f[20], f[21], f[22], own[file + 0]
          }
          { i = index($0, ":"); from = substr($0, 1, i - 1); line = substr($0, i + 1) }
          from ~ /statm$/ { split(line, m, " "); own[from + 0] = m[1] " " m[2] " " m[3]; next }
          from == file { text = text " " line; next }
          { tell(); file = from; text = line }
          END { tell() }'
        show /proc/uptime
        ;;
      # And in the folder of what it runs, or in its name, where they could pass for the line of
      # another. \`ls -b\` writes it all in one line, but BusyBox has no \`-b\`: there, one by one.
      'who '*)
        set -- \${q#who }
        if [ "$escaped" ]; then
          for p; do set -- "$@" "$p/exe"; done
          ls -ldnb "$@"
        else ls -ldn "$@"; fi | awk '
          /^d/ { print $NF, $3 }
          /^l/ && (i = index($0, "/exe -> ")) {
            pid = substr($0, 1, i - 1); sub(/.* /, "", pid)
            name = substr($0, i + 8); sub(/.*\\//, "", name)
            print pid "=" name
          }'
        [ "$escaped" ] || for p; do
          v=$(readlink "$p/exe") || continue
          set -f; IFS=$n; set -- \${v##*/}; IFS=' '; printf '%s/%s\\n' "$p" "$*"; unset IFS; set +f
        done
        ;;
      'owners '*) ls -ldn \${q#owners } | awk '/^d/ { print $NF, $3 }' ;;
      # An ARM processor does not say its name there. Some versions of \`lscpu\` indent what they print.
      once) grep -m 1 '^model name' /proc/cpuinfo /dev/null || lscpu | awk '/^ *Model name:/ { print "/proc/cpuinfo:" $0; exit }'; grep -m 1 '^KernelPageSize' /proc/self/smaps /dev/null${wsl ? `; printf '=%s\\t%s\\n' ${PID_SPACE_PATH} "$(readlink ${PID_SPACE_PATH})"` : ''} ;;
      users) awk -F : '{ print $1 "::" $3 ":" }' /etc/passwd ;;
      about)
        grep '^PRETTY_NAME=' ${OS_RELEASE_PATHS.join(' ')}
        show ${Object.values(DMI_FILES).map((file) => `${SYS_DMI_PATH}/${file}`).join(' ')} ${DEVICE_TREE_MODEL_PATH}
        ;;
      # The file has a serial number for each module, which stays here.
      modules) grep ${UDEV_MEMORY_ARGS.map(quoted).join(' ')} ;;
      addresses) ip -o -4 addr; for d in /sys/class/net/*; do show "$d/operstate"; done ;;${answers}
`,
    around
  )
}

/** The script of the connection that is only for the Windows of a WSL: its PowerShell, started with `args`, answers
 *  each `helper <id> <question>` with a line of its own (src/win-host.ts), and nothing else is said but in frames. */
export const windowsScript = (args: readonly string[]): string => script('', LENT_ANSWERS, `answered() { :; }\n${lent(args, true).trim()}`)

/** How many questions the Mac's helper answers before another takes its place: each leaves about
 *  1 KB behind in it, on a Mac with macOS 26. */
const MAC_HELPER_ANSWERS = 5_000

/** What the Mac's helper is asked once: the name of a Mac with an Apple chip, and the memory modules and the GPUs of one
 *  with Intel. An `osascript` of its own for each would hold up everything else for as long as it takes to start, which
 *  is many seconds on a Mac that is busy. */
const MAC_ONCE = { name: macNameFunction, modules: macModulesFunction, gpus: macGpuFunction } as const
export type MacOnce = keyof typeof MAC_ONCE

/**
 * The Mac's helper, JavaScript for Automation (macOS 10.10 and later). No program that macOS has
 * says how busy each core is, so it asks the kernel, as Node does. It answers
 *   now             `now <epoch ms> <load 1> <load 5> <load 15> <system> <busy>.<idle> …`, a core
 *                   each, in ticks of 1/100 s since the Mac started. All but the load is in base 36,
 *                   and what is the system's comes once for all the cores, or the most that a Mac has,
 *                   32, would not fit in a frame
 *   temps <keys>    `temps <JSON>`: what macTempFunction gives for those keys, of temperatures and watts
 *   battery         `battery <JSON>`: what macBatteryFunction gives
 *   gpus <n>        `gpus <how many pieces> <the one with that number>`: what MAC_ONCE gives, which does not fit in a
 *                   frame. It is read for the first piece; and so `name <n>` and `modules <n>`
 * It ends with its input. The script does not know which process it is, so one that hangs in an answer is ended by the
 * system (`alarm`), STAY_SECONDS after that.
 */
export const MAC_HELPER_SCRIPT = `${macTempFunction('temps')}
${macBatteryFunction('battery')}
var once = { ${Object.entries(MAC_ONCE).map(([which, says]) => `${which}: ${says('')}`).join(',\n')} };
function run() {
ObjC.import('Foundation');
ObjC.bindFunction('mach_task_self', ['unsigned int', []]);
ObjC.bindFunction('mach_host_self', ['unsigned int', []]);
ObjC.bindFunction('host_processor_info', ['int', ['unsigned int', 'int', 'void *', 'void *', 'void *']]);
ObjC.bindFunction('vm_deallocate', ['int', ['unsigned int', 'unsigned long', 'unsigned long']]);
ObjC.bindFunction('memcpy', ['void *', ['void *', 'unsigned long', 'unsigned long']]);
ObjC.bindFunction('getloadavg', ['int', ['void *', 'int']]);
ObjC.bindFunction('read', ['long', ['int', 'void *', 'unsigned long']]);
ObjC.bindFunction('write', ['long', ['int', 'void *', 'unsigned long']]);
ObjC.bindFunction('exit', ['void', ['int']]);
ObjC.bindFunction('alarm', ['unsigned int', ['unsigned int']]);
${VIEW}
var mark = ObjC.unwrap($.NSProcessInfo.processInfo.environment.objectForKey('N')), host = $.mach_host_self(), task = $.mach_task_self(), count = room(4), where = room(8), size = room(4), loads = room(24), input = room(1024), held = '', whole = {};
function now() {
  if ($.host_processor_info(host, 2, count.mutableBytes, where.mutableBytes, size.mutableBytes) !== 0) return 'now';
  var at = Date.now().toString(36), w = view(where), from = w.getUint32(0, true) + w.getUint32(4, true) * 4294967296, long = view(size).getUint32(0, true) * 4, copy = room(long), out = ['now', at];
  $.memcpy(copy.mutableBytes, from, long);
  $.vm_deallocate(task, from, long);
  $.getloadavg(loads.mutableBytes, 3);
  var l = view(loads), c = view(copy), system = 0, cores = [];
  for (var i = 0; i < 24; i += 8) out.push(l.getFloat64(i, true).toFixed(2));
  for (var k = 0; k + 16 <= long; k += 16) {
    var own = c.getUint32(k + 4, true);
    system += own;
    cores.push((c.getUint32(k, true) + own + c.getUint32(k + 12, true)).toString(36) + '.' + c.getUint32(k + 8, true).toString(36));
  }
  return out.concat(system.toString(36), cores).join(' ');
}
function piece(which, n) {
  if (n === 0) whole[which] = ObjC.unwrap($(once[which]()).dataUsingEncoding(4).base64EncodedStringWithOptions(0));
  return [which, Math.ceil(whole[which].length / ${PIECE}) || 1, whole[which].substr(n * ${PIECE}, ${PIECE})].join(' ');
}
for (var left = ${MAC_HELPER_ANSWERS}; left > 0 || held !== ''; ) {
  $.alarm(${STAY_SECONDS});
  var end = held.indexOf('\\n');
  if (end < 0) {
    $.alarm(0);
    var got = $.read(0, input.mutableBytes, 1024);
    if (!(got > 0)) $.exit(1);
    held += ObjC.unwrap($.NSString.alloc.initWithDataEncoding(input.subdataWithRange($.NSMakeRange(0, got)), 4));
    continue;
  }
  var asked = held.slice(0, end), said = asked, words = asked.split(' ');
  held = held.slice(end + 1);
  left--;
  try { said = asked === 'now' ? now() : asked === 'battery' ? 'battery ' + battery() : once[words[0]] ? piece(words[0], Number(words[1])) : 'temps ' + temps([asked.replace('temps ', '')]); } catch (e) {}
  var answer = $('\\u0001' + mark + ' ' + said + '\\u0002').dataUsingEncoding(4);
  $.write(1, answer.bytes, answer.length);
}
}`

/** The script for a Mac: its answers are what the programs of macOS print, as they print it. What
 *  `top` says is put in frames by `awk`: a shell would read it one letter at a time. */
export const MAC_SCRIPT = script(
    `
${RUN}
unset LC_ALL LANG
export N LC_CTYPE=UTF-8 TZ=UTC
cd /
`,
    `${RUN_ANSWERS}
      volume) for v in /Volumes/*; do [ -L "$v" ] && [ "$v" -ef / ] && printf '%s\\n' "\${v##*/}"; done ;;
      'top '*)
        [ "$top" ] && kill -9 "$top"
        top=
        # Should the script be killed, writing to nobody is what ends it.
        [ "$q" = 'top off' ] || { (trap - PIPE; exec ${TOP_PATH} ${TOP_ARGS('"${q#top }"').join(' ')}) >&5 3>&- 4>&- 6<&- & top=$!; }
        # What counts the time has to know of it.
        stay
        ;;
`,
    `
J=${quoted(MAC_HELPER_SCRIPT)}
{
  exec 5>&1
  serve 4>&1 >&3 | {
    while ${OSASCRIPT_PATH} -l JavaScript -e "$J" >&3 5>&-; do :; done
    ${GONE}
  }
} | awk '{ printf "\\001%s top %s\\002", ENVIRON["N"], $0; fflush() }' >&3
`
)
