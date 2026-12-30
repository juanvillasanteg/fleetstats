# Changelog

## 0.4.0

A card for each computer, with its Windows and its WSLs together. Orca does not ask to approve this update.

- **One card for each computer**: its Windows and its WSLs share it. Each host is whole or in one line, with its GPU, its processor and its memory, and one button folds them all. **Settings > Appearance** has what a line shows.
- **The WSLs of this computer**, with nothing to install in them: open one, and turn it on in **Settings > Hosts**. FleetStats only reads a WSL that is on, and lets it turn itself off.
- **The Windows of a WSL that you read over SSH**, with its disks, its temperature and its processes: turn on **Its Windows** in **Settings > Hosts**. It takes about 150 MB of memory there.
- **Choose what the status bar shows**: up to two hosts, each with its GPU and a short name if you like, or the busiest one. If it showed all your hosts, it now shows the busiest.
- **Every setting is in the panel**, in one page with sections, and none is left in Orca's own. What you had chosen is kept. Three can no longer be changed: where Orca's command is, which is found by itself, **Monitor in the background**, which is now always on, and **Language**, which is Orca's unless you had chosen another.
- **Steadier over SSH**: a Mac or a Linux host that is very busy is read, and a connection is no longer cut now and then after five minutes.

## 0.3.0

See what happened in a graph, and know in time when a disk fills up. Orca does not ask to approve this update.

- **Choose a stretch of a graph**: in the panel of a component, drag over a graph, and its figures become those of that time: the highest, the lowest, the average and the totals. With the keyboard, Shift and the arrows.
- **A disk that is nearly full** is in red, and there is an alert, once each time: with less than 10% free, and less than 25 GB too. **Settings** has a switch for the alert.
- **Save energy**, in **Settings**: everything on screen is drawn every 10 seconds, always or only on battery. It takes half the processor time of the usual refresh rate, measured on Windows with three other hosts. It is off at first.
- **Figures that keep up**: on Windows and Linux, with the panel open, what the disk of this computer moves goes at the refresh rate, up to once a second, and not every 20 seconds. So do the temperature of the processor on Windows, and that of an NVIDIA GPU and its watts in a computer without a battery.

## 0.2.0

More computers, added from the panel, and more of each. It needs Orca 1.4.277 or newer: 0.1.0 said 1.4.274, but that one does not install it. Orca does not ask to approve this update.

- **Add a computer**: the **+** under your hosts says how, with Orca or over SSH. Of a host that tells little, **More stats** says what is missing and how to have it.
- **SSH without leaving the panel**: write the address, the username, the port and the key file of a new host, or paste its `ssh` command. The names in your SSH configuration are there as before.
- **Rename any host**, this computer too, from its page or from **Settings**.
- **Every GPU of a computer that has several**, with its own graphs and figures. The power in all is that of the processor and of every GPU that says its own, so in such a computer its graph begins again once. On Windows the first one, which the overview shows, may now be another: one that is not in the processor.
- **How fast the processor goes**, in GHz: now, on Windows and WSL, and its base speed beside its name, wherever it is known.
- **On a Mac with an Intel processor**: the name of the GPU, the memory modules and the watts of the processor, and of an AMD GPU its memory, temperature and watts too.
- **User and System in the overview**, as on the page of each host.
- **The bars no longer show how high each one got.** **Show peaks**, in **Settings**, draws it again, in grey.
- **The cores** take the same room as graphs and as a heatmap, and the two kinds of an Apple chip have a map each.
- **A laptop with a full battery** keeps the graph of its power.
- **Less to read**: icons and a few words instead of sentences, and what to look at first when SSH does not connect.
- **The load average is no longer in the panel.** It nearly always said the same as the graph of the processor.
- **Less work with paired hosts**: with the panel open, each one that has the plugin is asked when it should have something new. At the usual refresh rate that is far less often than before, and what it says is seen sooner.
- **A lighter download**: 2 MB instead of 8.

**Tried by now** on a Windows computer with a Snapdragon processor and on a Mac with an Intel one, besides Windows and WSL 2. Not yet on a real Mac with Apple silicon, nor on a real computer with only Linux. Over SSH, only WSL 2 has been read, and more than two GPUs have been tried only with invented data. If something looks wrong, please say so with **Report a problem**, at the end of **Settings**.

**If you go back to 0.1.0**, it leaves out the names you have given, and the hosts over SSH that have a port, a key file, an IPv6 address or an `@` in the username. If you change any host over SSH there, all of those are lost for good.

## 0.1.0

The first version of FleetStats: how this computer and every host paired with Orca are doing, in Orca's sidebar.

- **What you see**: the processor and each of its cores, memory, GPU, temperatures, power, network, disks, battery and processes, for up to the last six hours. There is an overview of all the hosts, a page for each and a panel for each component.
- **With its details**: the watts and the health of a laptop's battery, how much was received and sent each day, the slots of the memory and what is in them, and the processes, to search and sort.
- **Without looking**: the status bar says how busy this computer is, or which host is over a limit, and an alert says when one runs short of memory.
- **On Windows, WSL 2, Linux and macOS.** Install it on each host to see everything about it, or read one with Linux or macOS over SSH, with nothing to install there. Each shows what its system tells without administrator rights, and the rest is left out.
- **Not tried yet**: on real computers it has been used only with Windows and WSL 2, on three of them, one a laptop with a battery. Macs, computers with only Linux and ARM processors have been tried only on GitHub's virtual machines and with invented data. If something looks wrong, please say so with **Report a problem**, at the end of its Settings.

It needs Orca 1.4.274 or newer. Hosts that run [Fleet Monitor](https://github.com/mswdev/orca-fleet-monitor), which it started from, are read too. The [README](https://github.com/juanvillasanteg/fleetstats#readme) says what is read on each system.
