# The WSLs of this computer

On Windows, FleetStats can read the WSLs of the same computer. There is nothing to install or to set up in them, and they do not have to be paired with Orca. You choose which, one by one, and none is read until you do: with **Its WSL: Ubuntu**, or whichever it is, under this computer in **Settings > Hosts**, or with **Show its WSL: Ubuntu** in the options of the page of this computer. You take it out in either.

- **What you are offered is what is on.** To choose one that is off, open it first. Those that you have chosen are always there. Until you choose one, Windows is asked which there are only while one of those two is open.
- **It is one more host**, in one line under this Windows in the same card until you open it. Taking it out forgets it, with the name you gave it and what it had moved each day.

A host that has the plugin, or that you read over SSH, goes on as it is: this is only for the WSLs of the computer where the panel is.

## It never turns one on, nor keeps one on

- **One that is off is shown as Off**, with no alert, and is read again by itself as soon as you use it. Nor does the status bar count it as a host that is off. Windows is only asked which ones are on.
- **When nobody else is using it, FleetStats leaves it**, so it turns itself off as it always has, some 15 seconds later. Until then it is **Not in use**. That is noticed with the next reading, or within 15 seconds when it is read seldom. Two FleetStats on the same computer do not take each other for somebody.
- **It is the WSL itself that says whether somebody is using it.** One with a program made to deceive could say so for good, and stay on for as long as you have it chosen.
- **One that goes on being on with nobody in it**, because it is set to, is looked at again after half a minute, and after twice as long each time, for FleetStats not to be what keeps it on.
- **When you come back to it, you do not wait for that.** Windows shows that a session has begun, and the WSL is looked at with the next reading. In which WSL that session is would be in what the program was started with, which FleetStats never reads. So if you go on opening another one, this one is looked at less and less often for that. **Try again now**, on its page, looks at once.
- **There is one moment that cannot be helped.** WSL has no way to come in only if it is on. If you turn one off in the same tenth of a second in which FleetStats comes in, or half a second on a very busy computer, it turns on again. FleetStats notices it, leaves before reading anything, and it turns itself off some 15 seconds later. If it was you who turned it on right then, it is read within some 20 seconds. This can only happen as it comes in, and not with each reading.

## What is read, and what it costs

- **What a WSL has of its own**: its processor, its memory, its network, its disk and its processes. The temperature, the watts, the GPU and the battery are those of the computer, and are shown with this Windows.
- **Nothing is copied to it or changed in it.** Its own `/bin/sh` runs a script from memory, as your user there, for as long as it is read: the same one as [over SSH](ssh.md#once-it-is-read), and it starts no program of Windows. While it runs, that `sh` is called `fleetstats` in the list of its processes.
- **It costs little.** On a desktop with 16 logical processors, coming in takes 0.3 seconds and each reading a few milliseconds, with 9 MB in Windows. While one that you have chosen is not read, as it is off or not in use, Windows is asked every 5 seconds which are on with the panel open, and as seldom as you have the hosts read with it closed. It takes 0.05 seconds. For one that is on and not in use it is asked for its processes too, which takes 0.03 seconds of one core with 350 of them.

## When it is not there, or is not read

- **It is there once.** One that is also paired, or read over SSH, is shown as that one, which is known only by a mark that each WSL has, another every time that it turns on. If that one does not answer for 5 minutes, it is read from here again, and the status bar goes with it. A paired one with an earlier version of FleetStats, or with no plugin, does not say it: both are shown, and the page of the one read from here asks you whether they are the same. One that is paired with the plugin up to date is not offered, unless others are on too: which of them it is cannot be known until it is read.
- **Not offered**: those of Docker Desktop and of Rancher Desktop, and WSL 1, which has the processors and the memory of its Windows.
- **The programs of Windows are turned off in it** (`interop`, in its `/etc/wsl.conf`): without that it cannot be known whether anybody is using it, so it is not read. Its page says how to turn them on.
- **Whoever manages your computer does not allow WSL**, or it was taken out of Windows: it says so. One that is installed again is another one, also with the same name.

[src/wsl-reader.ts](../src/wsl-reader.ts) has when it comes in and when it leaves, and [src/programs.ts](../src/programs.ts) what it runs.
