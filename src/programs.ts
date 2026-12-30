// Every program FleetStats may run, on which system, what for, and exactly what it is asked.
// If you are deciding whether to install it, this is the list to read.
//
// How to read it
//   files   where the program is, by its full path, so that nothing else with its name can be run
//           in its place. `%SystemRoot%` and `%ProgramFiles%` are Windows' own folders, and
//           `<PATH>` those of your PATH: only for `ssh`, which says why.
//   asks    its arguments, one list for each way it is run. `<this>` is a value filled in when it
//           runs, never an option; `<these...>` is one or more. A list inside one is there whole or
//           not at all.
//   uses    for a program that is given a script: the commands, classes and functions in it.
//
// How it is kept true
//   - src/start.ts is the only file that can start a program, and it refuses one that is not here
//     or is asked something else. A host over SSH is asked for one only after the same check.
//   - test/programs.test.ts fails when the code starts a program that is not here, when one here
//     is no longer used, when a script uses something its `uses` does not say, and when the code
//     that is published could make a network request.
//
// What that cannot see
//   - What a program does once it is running. `ssh` follows your own SSH configuration.
//   - Everything a script could do. A script is read as text, not understood: a command written
//     some unusual way, or put together as it runs, would get past.
//   - Someone who means to get round it. It is there for what slips in unnoticed.

/** The arguments of a program, with those that are only there sometimes in a list of their own. */
export type Asked = readonly (string | readonly string[])[]

export type Program = {
  on: 'every computer' | 'Windows' | 'Linux' | 'WSL' | 'Mac'
  files: readonly string[]
  asks: readonly Asked[]
  uses?: readonly string[]
  why: string
}

export const PROGRAMS: readonly Program[] = [
  // --- Every computer ------------------------------------------------------------------------
  {
    on: 'every computer',
    files: ["<Orca's own command>"],
    asks: [
      ['environment', 'list', '--json'],
      ['host', 'list', '--json'],
      ['status', '--json'],
      ['diagnostics', 'memory', '--json'],
      ['diagnostics', 'memory', '--json', '--environment', '<host>'],
      ['plugin', 'list', '--json'],
      ['plugin', 'list', '--environment', '<host>', '--json'],
      ['plugin', 'logs', '<plugin>', '--environment', '<host>', '--json'],
      ['plugin', 'open', '<plugin>', '--panel', 'fleet', '--json']
    ],
    why: 'Which hosts are paired, what they say about themselves, and showing the panel. Orca is what talks to the hosts. And which version Orca is, once the settings of the panel are opened, for the report of a problem.'
  },
  {
    on: 'every computer',
    // The first `ssh` in the PATH (findSsh, src/ssh.ts), and after those the one of the system. Not
    // that one before the others: many people use another, Git's or a newer one, because their keys are
    // in its agent or only it knows how to use them, and would be left without their hosts.
    //
    // Who could put another one first, and whether that would give them something they do not have:
    //   Linux, Mac   the system's folders are root's. The others in a PATH, such as ~/.local/bin or
    //                Homebrew's, are of the person themselves. Whoever can write there is that person
    //                already, and can as well change ~/.ssh/config, whose ProxyCommand `ssh` runs, or
    //                what a terminal of Orca's starts with.
    //   Windows      the system's folders are an administrator's, and come before the person's own.
    //                An installer can have added one that anybody on the computer can write to: that
    //                puts at risk everything that is found by the PATH, `git` in Orca itself first of all,
    //                and going round it only here would mend nothing.
    // What would give them something is the folder Orca was started from: it can be a repository, with an
    // `ssh` of whoever wrote it. On Windows a program with no path is looked for there before the PATH,
    // and an entry of the PATH that is empty or not absolute leads there on any system. So `ssh` is found
    // here, only in absolute folders, and started by its full path. On Linux and a Mac, a host on the way
    // (ProxyJump) is another `ssh`, which a shell finds by its name: it is given the same folders and no
    // other, so it is the same one.
    files: ['<PATH>/ssh'],
    asks: [
      [
        '-T',
        '-o', 'LogLevel=ERROR',
        '-o', 'BatchMode=yes',
        '-o', 'StrictHostKeyChecking=yes',
        '-o', 'UpdateHostKeys=no',
        '-o', 'ControlPath=none',
        '-o', 'ConnectTimeout=6',
        '-o', 'ServerAliveInterval=15',
        '-o', 'ClearAllForwardings=yes',
        '-o', 'ForwardAgent=no',
        '-o', 'ForwardX11=no',
        '-o', 'RemoteCommand=none',
        '-o', 'PermitLocalCommand=no',
        ['-p', '<port>'],
        ['-i', '<key file>', '-o', 'IdentityFile=none', '-o', 'IdentitiesOnly=yes'],
        '<host>',
        `exec /usr/bin/env -i /bin/sh -c 'read -r s; eval "$s"'`
      ]
    ],
    // What each option is for:
    //   LogLevel         it says only what goes wrong, and not what the host has to say as one connects.
    //   BatchMode, StrictHostKeyChecking   it never asks anything, and connects only to a host
    //                    whose key you already have.
    //   UpdateHostKeys   a host may offer more keys of its own, which `ssh` can learn by itself. One
    //                    that has been broken into could leave there a key of somebody else's, good
    //                    for after it has been cleaned.
    //   ControlPath      no connection of yours is used, which may have been opened without looking
    //                    at the key, nor is this one left for others: ending it would end theirs.
    //   ClearAllForwardings, ForwardAgent, ForwardX11   nothing of this computer is within reach of
    //                    the host.
    //   RemoteCommand    a command of your own configuration does not run instead of this one.
    //   PermitLocalCommand   nor one of it here, which it may have for each time you connect: this does it
    //                    by itself, and again and again.
    //   ServerAliveInterval, ConnectTimeout   one that does not answer is noticed.
    // And what the person wrote for that host, with the rules of src/ssh-to.ts, which leave nothing in it that
    // `ssh` or a shell could read as anything else:
    //   <host>           a name of your SSH configuration, or a name or an address, with the username before
    //                    it if there is one.
    //   -p               its port. Without it, `ssh` uses what your configuration says, or 22.
    //   -i               where its key is. `ssh` opens it; FleetStats does not even look whether it is there.
    //   IdentitiesOnly   then that key is used, and those that your configuration has for that host: not every
    //                    one that your agent has, which `ssh` would try first. A host sends away who tries too
    //                    many, and another that would do would hide that this one does not. Your agent is still
    //                    asked for that very key: it is what opens one with a passphrase.
    //   IdentityFile=none   nor those that `ssh` looks for by itself, as ~/.ssh/id_ed25519, which it would do
    //                    when that file is not there.
    // A host on the way to another (ProxyJump) is another `ssh`, which these do not reach. It is
    // started with SSH_ASKPASS_REQUIRE=never, so that it opens no window to ask for a password, and
    // away from the terminal Orca may have been started from, so that it does not ask there.
    why: 'Only for the hosts you have chosen in the panel, or to test one when you press the button for it. The last line is what runs on the host: its own shell, with nothing of your environment there and with the script it is sent. OVER_SSH, below, says what is in that script.'
  },

  // --- Windows -------------------------------------------------------------------------------
  {
    on: 'Windows',
    files: ['%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'],
    asks: [['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', '<the script in src/win-host.ts>']],
    uses: [
      'New-Object', 'Where-Object', 'ForEach-Object', 'ConvertTo-Json', 'Add-Type', 'Get-CimInstance', 'New-CimInstance', 'Invoke-CimMethod', 'Win32_Volume', 'Win32_VideoController', 'Win32_PnPEntity', 'GetDeviceProperties',
      'System.Diagnostics.PerformanceCounter', 'System.Diagnostics.PerformanceCounterCategory', 'System.Diagnostics.CounterSampleCalculator', 'System.Diagnostics.Process',
      'System.Net.NetworkInformation.NetworkInterface', 'System.Net.NetworkInformation.IPGlobalProperties', 'System.Net.IPAddress', 'System.IO.DriveInfo', 'System.IO.DriveType',
      // The GPUs, and which WSLs there are.
      'Microsoft.Win32.Registry', 'System.Windows.Forms.SystemInformation',
      // How fast the battery charges and what it holds, which the one above does not say, and how many times
      // it has been charged. They are part of Windows, as the rest is, and only that is read of them.
      'Windows.Devices.Power.Battery', 'BatteryCycleCount',
      'System.IO.StreamWriter', 'System.Text.UTF8Encoding', 'System.Collections.ArrayList', 'System.Collections.Generic.List'
    ],
    why: "Memory, network, disks, GPU, battery, temperature, power, how fast the processor goes, processes and how long the virtual machines have run, from Windows' own counters. Where those have none of these, the names of the programs that are open say whether there is one of another maker. One is kept running, because starting it is what costs."
  },
  {
    on: 'Windows',
    files: ['%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'],
    asks: [['-NoProfile', '-NonInteractive', '-Command', '<the script in src/win-about.ts>']],
    // WMI has the serial number of each module of memory too. Each of these is asked for some properties by
    // their names, and that is not one of them.
    uses: ['New-Object', 'ConvertTo-Json', 'Get-CimInstance', 'Win32_OperatingSystem', 'Win32_PhysicalMemory', 'Win32_PhysicalMemoryArray', 'Microsoft.Win32.Registry', 'System.Text.UTF8Encoding'],
    why: 'Which Windows it is, which computer or board, and what memory it has. Once, and it ends: apart from the one above, for a slow answer to hold up nothing.'
  },
  {
    on: 'Windows',
    files: ['%SystemRoot%\\System32\\nvidia-smi.exe', '%ProgramFiles%\\NVIDIA Corporation\\NVSMI\\nvidia-smi.exe'],
    asks: [['--query-gpu=utilization.gpu,temperature.gpu,power.draw,memory.used,memory.total,name,pci.bus_id', '--format=csv,noheader,nounits', ['-lms', '<how often, in ms>']]],
    // `-lms` keeps it running, with an answer every so often: only while the panel shows this computer, and it ends with
    // that or with the plugin (src/nvidia-smi.ts).
    why: "An NVIDIA GPU's temperature and power. Not on a laptop, where asking would wake the GPU. One is kept running while the panel shows this computer, because starting it is what costs."
  },
  {
    on: 'Windows',
    files: ['%SystemRoot%\\System32\\qprocess.exe'],
    asks: [['*']],
    why: 'Whose each process is.'
  },
  {
    on: 'Windows',
    files: ['%SystemRoot%\\System32\\wsl.exe'],
    asks: [
      ['--list', '--running', '--quiet'],
      ['-d', '<WSL>', '-e', '/usr/bin/env', '-i', '/bin/sh', '-c', 'read -r s; eval "$s"; sleep 1']
    ],
    // The first says which are on, and turns none on. The second would, so it is only for one that has just been said to be
    // on, and ends at once if that is no longer so (src/wsl-reader.ts). `<WSL>` is a name that Windows itself has for one of
    // its own, with no other letters than A to Z, digits, `.`, `_` and `-`.
    why: 'Only for the WSLs of this computer that you have chosen in the panel, and the first one to show you which there are. The second line is what runs in one: its own shell, with nothing of your environment and with the script it is sent. OVER_SSH, below, says what is in that script. It ends as soon as nobody else is using that WSL, for it to turn itself off.'
  },
  {
    on: 'Windows',
    files: ['%SystemRoot%\\System32\\taskkill.exe'],
    asks: [['/PID', '<process id>', '/T', '/F']],
    why: "Ends Orca's command when it takes too long to answer, a connection of `ssh` and a session of `wsl.exe`: the one FleetStats itself started and what that one started, never another process."
  },

  // --- Linux ---------------------------------------------------------------------------------
  {
    on: 'Linux',
    files: ['/usr/bin/nvidia-smi'],
    asks: [['--query-gpu=utilization.gpu,temperature.gpu,power.draw,memory.used,memory.total,name,pci.bus_id', '--format=csv,noheader,nounits', ['-lms', '<how often, in ms>']]],
    why: "An NVIDIA GPU's load, temperature, power, memory and name. Only where NVIDIA's driver is loaded and the GPU is awake. As on Windows, one is kept running while the panel shows this computer, but not where the system may put the GPU to sleep, nor with a battery."
  },
  {
    on: 'Linux',
    files: ['/usr/sbin/zfs', '/sbin/zfs', '/usr/local/sbin/zfs'],
    asks: [['list', '-Hp', '-o', 'name,used,available', '-d', '0', '<pools...>']],
    why: 'How full each ZFS pool is. Only where there is one.'
  },
  {
    on: 'Linux',
    files: ['/usr/bin/grep', '/bin/grep'],
    asks: [['-hE', '^E:MEMORY_(ARRAY_NUM_DEVICES|DEVICE_[0-9]+_(SIZE|TYPE|FORM_FACTOR|LOCATOR|SPEED_MTS|CONFIGURED_SPEED_MTS|MANUFACTURER|PART_NUMBER))=', '/run/udev/data/+dmi:id']],
    why: "What memory it has, once. That file of systemd's has the serial number of each module too: `grep` takes only the lines that are wanted, so that FleetStats never reads the others."
  },
  {
    on: 'Linux',
    files: ['/usr/bin/lscpu'],
    asks: [[]],
    why: 'What an ARM processor is called, where Node does not know it. Once.'
  },
  {
    on: 'WSL',
    files: ['/usr/lib/wsl/lib/nvidia-smi'],
    asks: [['--query-gpu=utilization.gpu,temperature.gpu,power.draw,memory.used,memory.total,name,pci.bus_id', '--format=csv,noheader,nounits', ['-lms', '<how often, in ms>']]],
    why: "The same as on Linux, from where WSL has it. Not on battery, because WSL does not say whether the GPU is awake."
  },
  {
    on: 'WSL',
    files: ['/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe'],
    asks: [['-NoProfile', '-NonInteractive', '-Command', '<the script in src/linux-system.ts>']],
    uses: [
      'New-Object', 'Get-CimInstance', 'Invoke-CimMethod', 'GSA1_ACPIMethod', 'ZFCGetCurrentTemp', 'System.Diagnostics.PerformanceCounterCategory',
      'ConvertTo-Json', 'Win32_PhysicalMemory', 'Win32_PhysicalMemoryArray', 'Microsoft.Win32.Registry', 'System.Convert', 'System.Text.Encoding'
    ],
    why: "The processor's temperature, power and speed, which WSL does not have and its Windows does; and once, which computer or board that is, and what memory it has, without the serial number of any of it. GSA1_ACPIMethod is how a Gigabyte board says its temperature; other boards do not have it."
  },

  // --- Mac -----------------------------------------------------------------------------------
  {
    on: 'Mac',
    files: ['/usr/bin/vm_stat'],
    asks: [[]],
    why: 'What the memory is made of.'
  },
  {
    on: 'Mac',
    files: ['/usr/sbin/sysctl'],
    asks: [
      ['-n', 'hw.memsize', 'vm.swapusage', 'kern.memorystatus_vm_pressure_level', 'kern.memorystatus_level'],
      ['-n', 'hw.perflevel0.logicalcpu', 'hw.perflevel1.logicalcpu'],
      ['-n', 'hw.logicalcpu', 'hw.memsize', 'kern.boottime', 'machdep.cpu.brand_string'],
      ['-n', 'kern.osproductversion', 'hw.model', 'hw.memsize']
    ],
    why: 'How much memory there is, its pressure and its swap; how many cores are for performance and how many for efficiency; its version of macOS and which model it is; and, of a host over SSH, its processor and when it started.'
  },
  {
    on: 'Mac',
    files: ['/bin/ps'],
    asks: [['-axww', '-o', 'pid=,ppid=,uid=,user=,time=,lstart=,ucomm=']],
    why: 'The processes: their short names, owners, start and processor time. Never their arguments.'
  },
  {
    on: 'Mac',
    files: ['/usr/bin/top'],
    asks: [['-l', '0', '-s', '<seconds>', '-stats', 'pid,mem,power']],
    why: 'The memory and the energy of each process.'
  },
  {
    on: 'Mac',
    files: ['/sbin/route'],
    asks: [['-n', 'get', 'default']],
    why: 'Which network interface is in use.'
  },
  {
    on: 'Mac',
    files: ['/usr/sbin/netstat'],
    asks: [['-ibn', '-I', '<network interface>']],
    why: 'How much that interface has received and sent.'
  },
  {
    on: 'Mac',
    files: ['/usr/sbin/ioreg'],
    asks: [
      ['-r', '-d', '1', '-w', '0', '-c', 'IOBlockStorageDriver'],
      ['-r', '-d', '1', '-w', '0', '-c', 'IOAccelerator']
    ],
    why: 'How much the disks have read and written, and how busy the GPU is. One of AMD says there too how much of its memory is in use, its temperature and its watts.'
  },
  {
    on: 'Mac',
    files: ['/usr/bin/pmset'],
    asks: [['-g', 'batt']],
    why: 'The battery: its charge, whether it is in use and for how long it lasts.'
  },
  {
    on: 'Mac',
    files: ['/sbin/mount'],
    asks: [[]],
    why: 'Which disks there are.'
  },
  {
    on: 'Mac',
    files: ['/usr/bin/osascript'],
    asks: [['-l', 'JavaScript', '-e', '<the script in src/mac-system.ts>', '<the sensors of this chip>']],
    uses: [
      'Foundation', 'IOKit', 'NSData', 'mach_task_self',
      'IOServiceMatching', 'IOServiceGetMatchingService', 'IOServiceOpen', 'IOServiceClose', 'IOObjectRelease', 'IOConnectCallStructMethod'
    ],
    why: "The temperature of the processor and the GPU, and the watts of a processor of Intel, from the Mac's own sensors. It only reads them."
  },
  {
    on: 'Mac',
    files: ['/usr/bin/osascript'],
    asks: [['-l', 'JavaScript', '-e', '<the script in src/mac-system.ts>']],
    uses: ['Foundation', 'IOKit', 'IOServiceMatching', 'IOServiceGetMatchingService', 'IORegistryEntryCreateCFProperty', 'IOObjectRelease'],
    why: "The watts that go into the battery or out of it, what it can hold and how many times it has been charged. Each figure is asked for by its name: the battery's serial number is beside them, and `ioreg` would print it."
  },
  {
    on: 'Mac',
    files: ['/usr/bin/osascript'],
    asks: [['-l', 'JavaScript', '-e', '<the script in src/mac-system.ts>']],
    uses: [
      'Foundation', 'IOKit', 'NSMutableData', 'NSString', 'IOServiceMatching', 'IOServiceGetMatchingService', 'IOServiceGetMatchingServices', 'IOIteratorNext', 'IOObjectConformsTo',
      'IORegistryEntryGetRegistryEntryID', 'IORegistryEntryGetParentEntry', 'IORegistryEntryCreateCFProperty', 'IOObjectRelease'
    ],
    why: 'What each GPU is called, once, and only with an Intel processor. It asks for that one property of the card: `ioreg` would print all there is of every card in the Mac.'
  },
  {
    on: 'Mac',
    files: ['/usr/bin/osascript'],
    asks: [['-l', 'JavaScript', '-e', '<the script in src/mac-about.ts>']],
    uses: ['Foundation', 'IOKit', 'NSString', 'IORegistryEntryFromPath', 'IORegistryEntryCreateCFProperty', 'IOObjectRelease'],
    why: "The name the Mac is sold by, once. It asks for that one property: `system_profiler` would say the serial number beside it."
  },
  {
    on: 'Mac',
    files: ['/usr/bin/osascript'],
    asks: [['-l', 'JavaScript', '-e', '<the script in src/mac-about.ts>']],
    uses: ['Foundation', 'IOKit', 'IORegistryEntryFromPath', 'IORegistryEntryCreateCFProperty', 'IOObjectRelease'],
    why: 'The size, type, speed, maker and part of each memory module, once, and only with an Intel processor. Each is asked for by its name: the serial number of the module is beside them.'
  },
  {
    on: 'Mac',
    files: ['/usr/sbin/system_profiler'],
    asks: [['SPMemoryDataType', '-json']],
    why: "The type and the maker of its memory, once. Only on a Mac with an Apple chip: with Intel it would say the serial number of each module."
  },
  {
    on: 'Mac',
    files: ['/usr/sbin/scutil'],
    asks: [['--nwi']],
    why: 'The local addresses of a host over SSH, only while the panel shows them.'
  }
]

/** What the script for a host over SSH, or for a WSL of this Windows, can run there (src/ssh-scripts.ts). None of it is copied to
 *  the host or changes anything on it. */
type HostScript = {
  on: 'Linux' | 'Mac' | 'the Windows of a WSL' | 'a WSL of this Windows'
  /** The commands in the script, from the system's own folders. Those of the shell itself, such as
   *  `read` and `printf`, start nothing and are not here. */
  uses: readonly string[]
  /** The frameworks and functions in the script that `osascript` is given (MAC_HELPER_SCRIPT), or what is in the
   *  one of PowerShell (WINDOWS_HOST_SCRIPT, src/ssh-windows.ts). */
  helper?: readonly string[]
  why: string
}

export const OVER_SSH: readonly HostScript[] = [
  {
    on: 'Linux',
    uses: ['/bin/sh', '/usr/bin/env', '/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe', 'awk', 'cat', 'df', 'grep', 'ip', 'ls', 'lscpu', 'readlink', 'sleep', 'timeout', 'uname'],
    why: "The same figures as on this computer when it runs Linux, from the same files: `grep` and `awk` read them, `ip` says its local addresses, only while the panel shows them, `ls` says whose a process is and the name of what it runs (`readlink` that name, with BusyBox), `df` how full a disk is, `lscpu` the name of an ARM processor, and `sleep` counts the time after which the script ends by itself. PowerShell only in WSL, where `cat` hears what it still says once it is told to end, and `timeout` how long it takes. It can also be asked for the programs of Linux and WSL above, and for no other."
  },
  {
    on: 'a WSL of this Windows',
    uses: ['/bin/sh', '/usr/bin/env', 'awk', 'df', 'grep', 'ip', 'ls', 'lscpu', 'readlink', 'sleep', 'uname'],
    why: 'The same as on Linux, and no PowerShell: this Windows gives the figures of the computer itself. Its shell calls itself `fleetstats` while it runs, for another FleetStats not to take it for somebody who is using that WSL.'
  },
  {
    on: 'the Windows of a WSL',
    // In a connection of its own, and only once you have asked for the Windows of that WSL too.
    uses: ['/bin/sh', '/usr/bin/env', '/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe', 'cat', 'grep', 'sleep', 'timeout', 'uname'],
    helper: [
      'New-Object', 'Where-Object', 'ForEach-Object', 'ConvertTo-Json', 'Add-Type', 'Get-CimInstance', 'New-CimInstance', 'Invoke-CimMethod', 'Win32_Volume', 'Win32_VideoController', 'Win32_PnPEntity', 'GetDeviceProperties',
      'System.Diagnostics.PerformanceCounter', 'System.Diagnostics.PerformanceCounterCategory', 'System.Diagnostics.CounterSampleCalculator', 'System.Diagnostics.Process',
      'System.Net.NetworkInformation.NetworkInterface', 'System.Net.NetworkInformation.IPGlobalProperties', 'System.Net.IPAddress', 'System.IO.DriveInfo', 'System.IO.DriveType',
      'Microsoft.Win32.Registry', 'System.Windows.Forms.SystemInformation', 'Windows.Devices.Power.Battery', 'BatteryCycleCount',
      'System.IO.StreamWriter', 'System.Text.UTF8Encoding', 'System.Collections.ArrayList', 'System.Collections.Generic.List',
      // What Node says of a Windows by itself, and what that computer is.
      'Microsoft.VisualBasic.Devices.ComputerInfo', 'System.Diagnostics.Stopwatch', 'Environment', 'GSA1_ACPIMethod', 'ZFCGetCurrentTemp', 'Win32_OperatingSystem', 'Win32_PhysicalMemory', 'Win32_PhysicalMemoryArray'
    ],
    why: "The same PowerShell as on this computer when it runs Windows, started by the WSL, with the same questions and some more: its memory, how long it has been on and how busy its processors are, its name, and what computer it is. `grep` looks whether the WSL can start the programs of its Windows, `cat` hands on what that PowerShell says and `timeout` counts how long it takes to end. That PowerShell starts nothing and writes nothing there, and ends with the connection. It is asked for no other program."
  },
  {
    on: 'Mac',
    uses: ['/bin/sh', '/usr/bin/env', '/usr/bin/osascript', '/usr/bin/top', 'awk', 'df', 'sleep', 'uname'],
    helper: [
      'Foundation', 'IOKit', 'NSData', 'NSMakeRange', 'NSMutableData', 'NSProcessInfo', 'NSString', 'mach_host_self', 'mach_task_self',
      'IOServiceMatching', 'IOServiceGetMatchingService', 'IOServiceOpen', 'IOServiceClose', 'IOObjectRelease', 'IOConnectCallStructMethod',
      'IORegistryEntryFromPath', 'IORegistryEntryCreateCFProperty',
      'IOServiceGetMatchingServices', 'IOIteratorNext', 'IOObjectConformsTo', 'IORegistryEntryGetRegistryEntryID', 'IORegistryEntryGetParentEntry',
      'host_processor_info', 'getloadavg', 'vm_deallocate', 'memcpy', 'read', 'write', 'exit', 'alarm'
    ],
    why: "It is asked for the programs of Mac above, and for no other. `osascript` is kept running, for the temperatures and the watts, for the battery, for how busy each core is, which it asks the kernel, and, once, for its name, its memory modules and its GPUs; it reads the questions and writes the answers by itself. `top` is kept running too, for the memory of each process, and `awk` marks what it says."
  }
]
