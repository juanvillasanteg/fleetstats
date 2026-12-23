#!/bin/bash
# What a Mac gives to a plain shell. For trying things in the CI only.
cd "$(dirname "$0")"
say() { printf '\n=== %s\n' "$*"; }
say shells; ls -l /bin/sh /private/var/select/sh /bin/dash /bin/zsh /bin/ksh; /bin/sh -c 'echo "$BASH_VERSION"'; which perl ruby python3
say sysctl; sysctl hw.logicalcpu hw.memsize machdep.cpu.brand_string kern.boottime vm.loadavg kern.monotonicclock_usecs kern.monotoniclock_offset_usecs kern.osrelease hw.perflevel0.logicalcpu hw.perflevel1.logicalcpu hw.pagesize; uname -snrm; nproc 2>/dev/null
say vm_stat; vm_stat | head -4; say df; df -Pk /System/Volumes/Data /; say mount; mount
say volumes; /bin/sh -c 'for v in /Volumes/*; do [ -L "$v" ] && [ "$v" -ef / ] && echo "main: ${v##*/}"; done'
say route; route -n get default | grep interface; say netstat; netstat -ibn -I en0 | head -3; say pmset; pmset -g batt
say ioreg; ioreg -r -d 1 -w 0 -c IOBlockStorageDriver | grep -c Statistics; ioreg -r -d 1 -w 0 -c IOAccelerator | wc -c
say helper; ( echo q; sleep 1; echo q ) | osascript -l JavaScript helper.js N1 | cat -v; echo "status ${PIPESTATUS[1]}"
node -e 'console.log("node cores", require("os").cpus().map(c=>c.times.idle).join(" "))'
say "helper cost and memory over 6000 questions"
mkfifo q a; osascript -l JavaScript helper.js N1 <q >a & h=$!; exec 7>q 8<a
stat() { ps -o rss=,time= -p $h; }
echo x >&7; read -r _ <&8; stat
for r in 1 2 3; do i=0; while [ $i -lt 2000 ]; do echo x >&7; read -r _ <&8; i=$((i+1)); done; stat; done
exec 7>&-; sleep 0.5; kill -0 $h 2>/dev/null && echo "still there" || echo "ended at EOF"; rm -f q a
say costs
t() { local n=$1; shift; echo "$* x$n"; ( TIMEFORMAT='   %R s real %U user %S sys'; time for ((i=0;i<n;i++)); do "$@" >/dev/null 2>&1; done ) ; }
t 20 /usr/bin/vm_stat; t 20 /usr/sbin/sysctl -n hw.memsize vm.swapusage; t 20 /usr/sbin/netstat -ibn -I en0; t 5 /bin/ps -axww -o pid=,ppid=,uid=,user=,time=,lstart=,ucomm=; t 5 /usr/sbin/ioreg -r -d 1 -w 0 -c IOBlockStorageDriver; t 1 /usr/bin/top -l 1 -s 1 -stats pid,mem,power
ps -axww | wc -l
say "through sshd"
d=$(mktemp -d); ssh-keygen -q -t ed25519 -N '' -f $d/host; ssh-keygen -q -t ed25519 -N '' -f $d/key; cp $d/key.pub $d/auth; chmod 600 $d/auth
printf 'Port 29222\nListenAddress 127.0.0.1\nHostKey %s/host\nAuthorizedKeysFile %s/auth\nPidFile %s/pid\nStrictModes no\nPasswordAuthentication no\nUsePAM no\n' $d $d $d >$d/sshd_config
s() { ssh -p 29222 -i $d/key -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=no -o UserKnownHostsFile=$d/known 127.0.0.1 "$@"; }
/usr/sbin/sshd -f $d/sshd_config -E $d/log; sleep 1; s 'echo as me: $0 $PATH' || { cat $d/log; sudo /usr/sbin/sshd -f $d/sshd_config -E $d/log2; sleep 1; s 'echo with sudo: $0 $PATH' || cat $d/log2; }
s "exec /bin/sh -c 'read -r s; eval \"\$s\"'" <<<'uname -s; ps -o pid,pgid,ppid,command -p $$; ls -l /dev/fd/1; exit' 
( echo q; sleep 1; echo q ) | s "osascript -l JavaScript $PWD/helper.js N2" | cat -v
echo x | s '/usr/bin/top -l 2 -s 1 -stats pid,mem,power | tail -3'
s 'csrutil status; sw_vers'
true
