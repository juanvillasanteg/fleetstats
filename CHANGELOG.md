# Changelog

## 0.1.0

The first version of FleetStats: how this computer and every host paired with Orca are doing, in Orca's sidebar.

- **What you see**: the processor and each of its cores, memory, GPU, temperatures, power, network, disks, battery and processes, for up to the last six hours. There is an overview of all the hosts, a page for each and a panel for each component.
- **With its details**: the watts and the health of a laptop's battery, how much was received and sent each day, the slots of the memory and what is in them, and the processes, to search and sort.
- **Without looking**: the status bar says how busy this computer is, or which host is over a limit, and an alert says when one runs short of memory.
- **On Windows, WSL 2, Linux and macOS.** Install it on each host to see everything about it, or read one with Linux or macOS over SSH, with nothing to install there. Each shows what its system tells without administrator rights, and the rest is left out.
- **Not tried yet**: on real computers it has been used only with Windows and WSL 2, on three of them, one a laptop with a battery. Macs, computers with only Linux and ARM processors have been tried only on GitHub's virtual machines and with invented data. If something looks wrong, please say so with **Report a problem**, at the end of its Settings.

It needs Orca 1.4.274 or newer. It starts from [Fleet Monitor](https://github.com/mswdev/orca-fleet-monitor) 1.6.1 and [Activity Monitor](https://github.com/aamonnaig4/orca-plugins), and hosts that run Fleet Monitor are read too. The [README](https://github.com/juanvillasanteg/fleetstats#readme) says what is read on each system.
