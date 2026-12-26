# FleetStats

A plugin for [Orca](https://github.com/stablyai/orca) that shows how this computer and every host you have paired with it are doing: processor, memory, GPU, temperatures, power, network, disks, battery and processes, each with its last half hour, or up to its last six.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="media/fleet-light.png">
  <img src="media/fleet-dark.png" alt="The overview of three hosts, the page of one of them and its CPU panel, with invented data.">
</picture>

- **Overview**: a card for each host, which you can drag into the order you want. A WSL host sits under its Windows computer, and says that it is WSL also when that is not there.
- **A host's page**: a card for each component, with what it is at now and how it has been.
- **A component's panel**: its history, who is using it and its details. The one for processes is the full list, to search and sort.
- **Status bar**: how busy this computer's CPU and memory are, "12% · 45%", or which host is over a limit and why. Under **Settings** it can say how many hosts there are instead, or be turned off.
- **Alerts**: a desktop notification when a host runs short of memory.

A host shows only what it reports. A component it says nothing about is left out rather than shown empty.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="media/details-light.png">
  <img src="media/details-dark.png" alt="The memory, processes and battery panels of three hosts, with invented data.">
</picture>

## Install

It needs Orca 1.4.274 or newer. On a Linux desktop, Orca's command is `orca-ide` rather than `orca`.

```bash
orca plugin install juanvillasanteg/fleetstats
```

Orca lists what the plugin asks for and gives you the command that approves it. Then run **Show FleetStats** from the command palette, or click FleetStats in the status bar.

Install it on each paired host too, to see everything about it:

```bash
orca plugin install juanvillasanteg/fleetstats --environment "<host name>"
```

A paired host without the plugin still appears, with its memory and an estimate of its CPU, or only its memory if it has Windows, which is all Orca itself tells. One with Linux or macOS can be [read over SSH](#hosts-over-ssh) instead, with nothing to install on it. A host that runs [Fleet Monitor](https://github.com/mswdev/orca-fleet-monitor), which FleetStats comes from, is read as if it ran FleetStats.

The panel is in English. The status bar and the alerts follow Orca's language, in the eleven it comes in. Corrections to the translations are welcome.

## What is read on each system

Everything is read without administrator rights, from what the system already offers.

| | Windows | Linux | Mac |
| --- | --- | --- | --- |
| CPU, whole and per core | Yes | Yes | Yes, performance and efficiency cores apart |
| Memory | In use, with Task Manager's breakdown | In use | In use, with its breakdown, pressure and swap |
| Memory modules | Slots, type, speed, maker and part | The same, with systemd 248 or newer. In WSL, those of its Windows | Type and maker, with an Apple chip |
| System and model | Yes | Yes. In WSL, its own system and the computer of its Windows | Yes. With an Intel processor, the model's identifier |
| GPU load | Yes, from Windows 10 1709 | AMD and NVIDIA | Yes |
| GPU name and memory | Yes | NVIDIA | No |
| CPU temperature | The hottest thermal zone, which may not be the CPU's own sensor | Yes, where the kernel has a sensor | Yes, on the chips it knows |
| GPU temperature | NVIDIA, not on laptops | Yes, where there is a sensor | Yes, on the chips it knows |
| CPU power | Where Windows has an energy meter | Only in WSL, from its Windows | No |
| GPU power | NVIDIA, not on laptops | NVIDIA | No |
| Network and disks | Yes | Yes | Yes |
| Battery, and how long it will last or take to be full | Yes | Yes | Yes |
| Watts, health and cycles of the battery | What the battery reports | What the battery reports, but not in WSL | What the battery reports |
| Processes | Yes | Yes | Yes, with their energy impact |

- **Of several GPUs, the one with the most memory of its own is shown, and only that one**: its name, load, memory, temperature and power. What it does not give is left out, never taken from another; if it gives nothing at all, the next one is shown. A Mac does not say how much memory each has: there it is the first that is not in the processor, and if there are two of those the temperature is that of the hottest.
- **A GPU that is asleep is left alone.** Asking a laptop's second GPU for its figures would wake it and use its battery. It is at 0% while it sleeps, though the processor's own graphics, which are not shown, may be at work. WSL cannot tell whether it is asleep, so on battery it gives none of its GPU's figures.
- **Which computer it is and what memory it has** is what its maker wrote in it, and many wrote nothing: that is left out. A computer built from parts has the name of its board instead. Each module's speed is the one it runs at, with the most it can beside it when that is higher.
- **WSL has only a part of the memory of its Windows.** Its own figures are of that part. The modules and the model of the computer are there too, under the name of its Windows, unless that Windows is one of your hosts and says them itself. Where WSL cannot run Windows programs they are left out.
- **Local addresses** are those of this computer and of the hosts read over SSH, of the adapters that are connected, and only IPv4. A paired host's are not shown: it would have to write them where other computers can read them.
- **Intel GPUs on Linux** give no load without administrator rights, so they have none here.
- **User and System**, on the processor, are the programs' part and the system's own. What runs in a virtual machine or in WSL is of the programs on Windows and on Linux. What a Mac does with it has not been checked. A host with an earlier version gives only the two together, and so does a Windows that does not say how long its virtual machines have run. Now and then a very busy one says it too late for a reading, which then has only the total. So has one in which a virtual machine closes. In a graph, a bar whose time is over and in which they were known for three quarters of it is shared out as it was then; any other gives only the total.
- **On Linux the CPU comes to what `top` says.** Serving interrupts is work, and of the system. What the host of a virtual machine takes from it (`st`) is not work of that computer. A paired host with an earlier version leaves out software interrupts, so with a lot of network traffic it says less.
- **In what a Mac's memory is made of**, what an app says can be thrown away is counted once, with the apps. A paired host with an earlier version counts it with the cached files as well, so it says that less is free. This has not been compared with Activity Monitor on a Mac yet.
- **The memory of a process** is what its own system says: Task Manager's on Windows, and Activity Monitor's on a Mac. On Linux files and shared memory are left out, even those that no other process uses, so it is less than the `RES` of `top`. What several copies of a process still have in common is counted in each of them. A host with an earlier version gives `RES`, and so does one whose system does not tell them apart: its memory panel says so.
- **The name of a process** is that of its file. On Linux, one whose file is called like a version, `2.1.0`, has the name it gives itself, so that an update does not make it another. A paired host with an earlier version still sends the number.
- **A paired host sends its busiest processes**, about 60, every 30 seconds. This computer and the hosts read over SSH have the full list.
- **The last bar of a graph is the newest reading**, and so is its last column of pixels and the last one of the map of the cores: it is what the figure says, and changes with each one, unless nothing has been read for two and a half minutes. Once its time is over and the next one starts, it is drawn as the others: a bar and a column of the map are the average of their time, and a column of pixels is the reading that stands out in it.
- **The last six hours are kept while Orca is open**, in memory only: closing it forgets them, but for some 15 minutes that a paired host has in its own log. Of the last half hour there is every reading, and of the rest each minute, with its average, its highest and its lowest. What was not read is a hole in the graph, as while a computer slept, or before a host was read for the first time.
- **An average and a total are of what was read.** Of a minute that was read only in part, only that part counts. What the network and the disk move, and the watts of the processor, are counted by the system itself: when some readings are missing, for up to two and a half minutes, the next one has what there was meanwhile. When the network was gone or it is another adapter, the count begins again, and a total can say less than there was, never more.
- **For how long something has been over its limit** does not depend on the time that the graphs cover, up to the half hour of which there is every reading. Of before that it is only known with the last hour or six chosen: with less it says "at least", and never more than there are readings of.
- **The first reading of a host's CPU can be an estimate**, from its load. It leaves the graph as soon as the CPU is measured. Estimates of a minute or more stay in it, as those of a host that had no plugin until then or whose plugin stopped for a while, but where there is something measured the average, the highest and the lowest are only of that. A host without the plugin has nothing else, and beside its CPU it says "estimated".
- **The watts of a battery are those that go into it or out of it.** On battery, that is what the whole laptop uses, with its screen. Plugged in, it is only what the battery takes: what the charger gives to the rest is not known, and so neither is what the whole laptop uses. It can be in use then too, as with a charger that gives too little, and it says so. The power of the processor and the GPU is of those two alone: it is a part of what the laptop uses, and never all of it.
- **The health of a battery** is what it holds when it is full, out of what it held when it was new. Many do not count how many times they have been charged. What does not go with the rest is left out, such as watts that never change or a size that no battery has. Two batteries of the same laptop are told as one, and that of a mouse or a headset is not told.
- **How long a battery takes to be full** is what is missing at the rate it charges now, but on a Mac, which works it out by itself. It charges more slowly near the end, so from 80% on it says "about", and it can be more.
- **In WSL, and in the other virtual machines that can be told, the battery is made up**: it has the charge of the real one, and so the time that is left, but not its watts nor what it holds, which are not told. **With a UPS connected by USB**, Windows tells of its battery and the computer's as if they were one: there is the charge and the time, as Windows has them, and neither watts nor health. On Linux a UPS is not told.
- **What the network moves each day** is in its panel: today, yesterday, the last 7 and 30 days, and a bar for each day. It is what the adapter in use counts. With a VPN that is its own adapter or the one under it, as the system says, and never both.
  - Each computer counts its own, by its own calendar, and that is what the others show. A host over SSH is counted from this computer, by its calendar and only while it is read, also when it is paired.
  - What was moved while Orca was closed is counted when it is known to be of today: Orca is opened again on the same day, or the computer started today. If there was a midnight on the way nobody knows how much was of each day, and it is left out.
  - When in doubt it counts less, and never more. What is moved in the seconds between two readings is missed when the adapter begins its count again, and up to a minute of it when another adapter takes its place. A computer that has started again while Orca was closed, and has already moved more than it had by then, is only counted the difference.
  - A day that was not counted has no bar and no figure, and a total says how many days it has: "2 of 30 days". The panel also says since when there is something.
  - A day that is over stays as it was if you travel. The next ones are of the new time zone, at the latest once Orca has started again.
- **Temperatures are in °C or °F**, as you choose under **Settings**. It is the same setting as **Temperatures in Fahrenheit**, among the plugin's in Orca.
- **There are no temperature limits.** The systems do not say what is too hot for each chip, so a temperature is never called high.

### What has been tried, and what has not

This panel has been used on real computers with **Windows and WSL 2 only**, three of them, one with an NVIDIA GPU beside its processor's own graphics. The rest has been tried only with invented data and automatic tests: Macs, Linux on its own hardware, Windows and Linux on ARM, AMD and Intel GPUs on Linux, laptops with two GPUs, and fleets of more than three hosts. So have the model and the memory modules of a computer with Linux or macOS, but for those that WSL asks of its Windows.

The code that reads a computer also runs on GitHub's virtual machines, and has worked on all of them: Linux and Windows, with Intel or AMD processors and with ARM ones, and Macs with Intel processors with every change, and Macs with Apple ones before a version is published, unless its notes say otherwise. Those machines have no battery, and hardly any has a GPU or a sensor to read. So nobody has seen yet how a real laptop with ARM is read, such as one with a Snapdragon: its battery, its Adreno GPU and its sensors.

The watts, the health and the cycles of a battery have been seen on one laptop with Windows, charging and in use, and were those that Windows itself says. On a Mac or on Linux nobody has seen them yet. Two batteries, a UPS and a charger that gives too little have been tried only with invented data.

Over SSH, a real host has been read only with WSL 2, from Windows and from Linux. GitHub's Linux and Mac machines read themselves over SSH, with the same figures as without it, and so does a container with BusyBox. There they are also made to fail to connect in most of the ways the panel tells apart. A log in in a browser and a security key have only been tried with invented ones. No Mac has been read over a network yet, nor one with a battery.

Most of the code that reads each system comes from Fleet Monitor, whose author measured it on Macs with an M1 Max and an M2 Max and on a Windows 11 desktop. If something looks wrong on your computer, please say so: **Report a problem**, at the end of the panel's **Settings**, begins an [issue](https://github.com/juanvillasanteg/fleetstats/issues) for you.

## Hosts over SSH

A host with Linux or macOS can be read over SSH, which gives everything there is of it, its full list of processes too. **Nothing has to be installed on it**, and it does not have to be paired with Orca.

1. Open **Settings** in the panel and, under **Hosts**, press the host, or **Add a host over SSH** for one that Orca does not have.
2. Choose the name you connect with: what you write after `ssh` in a terminal. The names in your `~/.ssh/config` are there to pick from. One that is like the host's name is suggested first, for that alone: nothing has been connected to. Any other name or address can be written.
3. **Test the connection**. FleetStats connects once with that name, to see that it works and that it is the right computer, and keeps nothing yet. Your own `ssh` does it, with the keys and the configuration it already has: FleetStats never sees a key, nor keeps one. It has to connect without asking for anything: with a key, and with the host already in `known_hosts`. The same goes for any host on the way to it (`ProxyJump`). A Mac has to have **Remote Login** on, in System Settings > General > Sharing.
4. When it works, FleetStats says how many cores and how much memory the host has, and whether that matches what Orca says of the paired one. Two computers can match, so it also says the hostname, unless it is the name you see already: check that it is the computer you expect, and save it. If its hostname is another one later, its page says so and it is still read.

Press the host again in **Settings** to see how its connection is, to change its SSH name or to stop reading it. When something is wrong, the same name can be tested again there.

A host that you add without Orca and pair afterwards is there twice, until you say on its page that they are the same one. One that you pair again is another for Orca: remove the old one under **Settings > Hosts**.

**It connects only to the hosts you have chosen**, and to test one, only when you press the button. Pairing a host with Orca is not enough, and its name there is never taken for an SSH one. It never accepts a key for you, nor a new one in place of the one that was known.

When it cannot connect it says why and what to do, and tries again less and less often: from 10 seconds to 5 minutes when the host does not answer, and from 5 minutes to an hour when somebody has to do something, such as when it does not let you in. You can try again at any moment from the host's page.

On Windows, what you do in a terminal has to be done in PowerShell: WSL has another `ssh`, with keys and a configuration of its own.

What you choose is kept by Orca, in this plugin's own data on this computer: an update leaves it alone, and uninstalling the plugin deletes it. If you had an `ssh-hosts.json` from before, its hosts are taken from it the first time and there is nothing to do.

The `ssh` that runs is the first one in your `PATH`, so that your keys and your agent are the ones you use in a terminal; [src/programs.ts](src/programs.ts) says more.

FleetStats keeps one connection open while it reads the host, and sends it a script that the host's own `/bin/sh` runs from memory, as your SSH user. It copies nothing to the host and changes nothing on it. It does not matter which shell you use there.

- **It ends with the connection**, and by itself some five minutes after a connection that was cut.
- **It costs little.** On a desktop with 450 processes, a reading takes 2 to 4 ms of one core, and up to 20 with the list of processes, or 30 with BusyBox, as in Alpine. The list is read only while you look at it and every 30 seconds otherwise. The first list costs more, because it asks for the name of every program: some 20 ms, and with BusyBox about 0.7 ms for each process, which is a fifth of a second with 300. After that only the new ones are asked for. It takes about 9 MB of memory; a Mac, some 30 MB more.
- **Windows hosts cannot be read this way.** They are read through the plugin.

[src/programs.ts](src/programs.ts) lists what the script runs on the host, and [src/ssh-scripts.ts](src/ssh-scripts.ts) is the script. If you copied the collector of an earlier version to a host, you can delete `~/.local/share/fleetstats` there.

## Privacy

- **What is read**: the figures above, the computer's name, its system, processor and uptime, its model or its board and its memory modules, and the name, process id, owner, start time and use of its processes. Never their arguments or their environment. Where a program's name comes from its path, only the name is kept. It asks for no serial number and no UUID.
- **Local addresses** are read only while the System panel of this computer or of a host over SSH is open, to be shown in it. FleetStats does not keep them, write them to the log, say them in an alert or send them to any other computer. Whoever can manage this Orca, also from a paired computer that you let do it, can open the panel here and see them, as anybody in front of it can.
- **What leaves the computer**: FleetStats makes no network requests of its own and sends nothing to its author or to anyone else. So that a paired computer can show this one, it writes a reading to its own log in Orca every 5 seconds, with what the computer is and how much it has received and sent each day, and its busiest processes every 30. Any Orca paired with this computer can read that log, and so can anyone who can run Orca's command line on it. Turn off **Publish this computer's readings** in the plugin's settings to stop it.
- **Report a problem** and **Star on GitHub**, at the end of **Settings**, ask Orca to open a page of GitHub in your browser, and only when you press them. The address of a report has the versions of FleetStats and of Orca, and whether this computer has Windows, macOS or Linux and an x64 or an arm64 processor: nothing else, and nothing of your other hosts. What you write there is public, and you can read it all before you send it.
- **Over SSH**, only for the hosts you choose, the host answers through your own connection. To offer you the names there are, FleetStats reads your `~/.ssh/config` and the files it includes when you open that part of the panel, and takes nothing but those names. The ones you choose stay on this computer: they are never written to the log, nor said in an alert. The folders its programs are in stay on it: only their names are sent.
- **It only looks.** It never changes anything on a host, and never closes a process other than the ones it starts itself.
- **What it runs**: to read a computer it runs a few programs that are already there, such as PowerShell on Windows or `ps` on a Mac. [src/programs.ts](src/programs.ts) lists every one, on which system, what for and exactly what it is asked. FleetStats refuses to start any other, or to ask a host for it over SSH, and a test fails when the code and the list do not agree. The list also says what that cannot see.

- **What is kept**: the history, in memory, for six hours, and it is lost when Orca closes. How much was received and sent each day is kept by Orca, in this plugin's own data: two figures for each of the last 40 days with something, of this computer and of each host over SSH; and of the last reading, what the adapter had counted, when that was and for how long the computer had been on. No program, address or network name. Of the adapter's name, and of the alias and the name of a host over SSH, there is only a mark that tells one from another. It is written every five minutes and when Orca closes: a computer that is cut off loses what it moved since the last time. An update leaves it alone, taking a host over SSH out takes out what it had, and uninstalling the plugin deletes it all. If Orca cannot understand what it kept, the days begin again, and the panel says since when.

## Develop

```bash
npm ci
npm run build:panel       # builds dashboard/dist/index.html
orca plugin dev load .    # loads this folder into Orca
```

`npm run dev:panel` shows the panel in a browser without Orca, at `http://127.0.0.1:4196/dev/`: with invented hosts, or with the real readings of the computer it runs on. [AGENTS.md](AGENTS.md) explains how the project is built, tested and published.

## Credits

FleetStats started from two plugins under the MIT licence, and would not exist without them:

- [Fleet Monitor](https://github.com/mswdev/orca-fleet-monitor), by mswdev and its contributors. The part that reads the hosts, the status bar item, the alerts and their translations come from it.
- [Activity Monitor](https://github.com/aamonnaig4/orca-plugins), by aamonnaig4. The first version of this panel was built on it.

The logos of Windows, macOS and Linux are trademarks of their owners, who have nothing to do with FleetStats: they only say which system each host has. Tux, the penguin, was drawn by Larry Ewing with The GIMP. The drawings used here are from [Remix Icon](https://remixicon.com), [Simple Icons](https://simpleicons.org) and [Ionicons](https://ionic.io/ionicons). All the other icons are from [Lucide](https://lucide.dev).

## License

[MIT](LICENSE). The panel is built with [Svelte](https://svelte.dev), and has icons of other projects. Their notices are in [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES).
