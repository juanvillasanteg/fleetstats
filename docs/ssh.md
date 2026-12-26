# Hosts over SSH

The steps to add one are in the [README](../README.md#hosts-over-ssh). This is what happens in them, and afterwards. A host with Windows can only be read through the plugin.

## To connect

**Test the connection** connects once and keeps nothing yet. It says how many cores and how much memory the host has and, if it is paired, whether that matches what Orca says of it. Two computers can match, so it also says the hostname, unless it is the name you see already: check that it is the one you expect, and save it. Press the host again in **Settings** to test it, to change its name or to stop reading it.

It has to connect without asking for anything: with a key, and with the host already in `known_hosts`, and so does any host on the way to it (`ProxyJump`). A Mac needs **Remote Login**, in System Settings > General > Sharing. On Windows, use PowerShell for what you do in a terminal: WSL has another `ssh`, with keys and a configuration of its own.

## Once it is read

- **It connects only to the hosts you have chosen.** Pairing one with Orca is not enough.
- **It uses your own `ssh`**, the first one in your `PATH`, with the keys and the configuration it already has. FleetStats never sees your keys, and never accepts the key of a host for you.
- **Nothing is copied to the host or changed on it.** One connection stays open, and the host's own `/bin/sh` runs a script from memory, as your SSH user. It ends with the connection, or by itself some five minutes after one that was cut.
- **It costs little.** On a desktop with 450 processes, a reading takes 2 to 4 ms of one core, and up to 20 with the list of processes, or 30 with BusyBox, as in Alpine. The first list costs more. The script takes about 9 MB of memory; on a Mac, some 30 MB more.
- **When it cannot connect** it says why and what to do, and tries again less and less often: at the latest after 5 minutes when the host does not answer, and after an hour when somebody has to do something. You can try again at any moment, from the host's page.
- **A host that you add here and pair afterwards** is there twice, until you say on its page that they are the same one. One that you pair again is another for Orca: remove the old one under **Settings > Hosts**.
- **What you choose is kept by Orca** on this computer. An update leaves it alone, and uninstalling the plugin deletes it.

[src/ssh-scripts.ts](../src/ssh-scripts.ts) is the script, and [src/programs.ts](../src/programs.ts) lists what it runs on the host.
