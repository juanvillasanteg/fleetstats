# Hosts over SSH

The steps to add one are in the [README](../README.md#hosts-over-ssh). This is what happens in them, and afterwards. A host with Windows can only be read through the plugin or, if it has a WSL that is read over SSH, [through that](#the-windows-of-a-wsl).

## To connect

A host is one that you write under **New host**, or a name of your SSH configuration. What your configuration says also counts for the ones you write.

- **Address**: a name, an IPv4 or an IPv6 address. Pasting `deploy@server:2222`, `[2001:db8::5]:2222` or a command such as `ssh -p 2222 -i ~/.ssh/key deploy@server` fills in the other fields. A command with any other option is not taken, and says so.
- **Username** and **Port**: when they are empty, `ssh` uses what your configuration says or, without that, your own username here and port 22. The same address with another port or username is another host.
- **Key file**: its whole path, or from `~/`, your own folder. On Windows, from a drive such as `C:\`, or from `~/`. It can have spaces, letters of any language, digits and `. _ - + @ = , ( ) ~`. It is refused with anything else, such as quotes, `%` or `$`, which `ssh` or a terminal could read in another way, and so is one on another computer (`\\server\key`).
- **Name**: what the host is called here. Without one, it goes by what you connect to. You can change it afterwards as that of any other host, with **Rename** on its page or the pencil in **Settings > Hosts**, and nothing is connected to for that.

Anything else that a host needs, such as another one on the way to it (`ProxyJump`), an IPv6 address with its adapter (`fe80::1%eth0`) or two keys, goes in your `~/.ssh/config`: give it a name there, and choose that one.

Only `ssh` opens the key. FleetStats keeps where it is, and does not even look whether it is there. With a key of its own, a host is tried with that one and those that your configuration has for it, and not with every key in your agent (`IdentitiesOnly`): `ssh` would try those first, and many hosts send away whoever tries more than a few. If the key has a passphrase, load it in the agent, which is still asked for it: FleetStats cannot give it, and `ssh` does not say that this is what is missing. On Windows the agent is one of its services, **OpenSSH Authentication Agent**, which comes turned off.

Tailscale SSH uses neither a key nor a password, but from time to time it may ask you to log in with a browser. FleetStats cannot do that for you: connect once in a terminal, open the address it shows, and test the connection again.

**Test the connection** connects once and keeps nothing yet. It says the hostname, and how many cores and how much memory the host has. If it is paired and that is not what Orca says of it, it says so. Two computers can have the same: check that the hostname is the one you expect, and save it. Press the host again in **Settings > Hosts** to test it, to change how it connects or to stop reading it.

It has to connect without asking for anything: with a key, and with the host already in `known_hosts`, and so does any host on the way to it (`ProxyJump`). A Mac needs **Remote Login**, in System Settings > General > Sharing. On Windows, use PowerShell for what you do in a terminal: WSL has another `ssh`, with keys and a configuration of its own.

## Once it is read

- **It connects only to the hosts you have chosen.** Pairing one with Orca is not enough.
- **It uses your own `ssh`**, the first one in your `PATH`, with the keys and the configuration it already has. FleetStats never sees a key, and never accepts the key of a host for you.
- **Nothing is copied to the host or changed on it.** One connection stays open, and the host's own `/bin/sh` runs a script from memory, as your SSH user. It ends with the connection, or by itself some five minutes after one that was cut.
- **It costs little.** On a desktop with 450 processes, a reading takes 2 to 4 ms of one core, and up to 20 with the list of processes, or 30 with BusyBox, as in Alpine. The first list costs more. The script takes about 9 MB of memory; on a Mac, some 30 MB more. In a WSL, one more `sh` waits beside it, with 0.2 MB, to start and end the PowerShell of its Windows that says how hot the processor is. With more than 90 seconds between two readings, each of them connects again and starts all of that anew.
- **A host that is very busy** gives its processor and its memory first. What does not come in time is left out, and comes with a later reading.
- **When it cannot connect** it says why and what to do, and tries again less and less often: at the latest after 5 minutes when the host does not answer, and after an hour when somebody has to do something. You can try again at any moment, from the host's page.
- **A host that you add here and pair afterwards** is there twice, until you say on its page that they are the same one. One that you pair again is another for Orca, and begins with its name there: remove the old one under **Settings > Hosts**.
- **What you choose or write is kept by Orca** on this computer. An update leaves it alone, and uninstalling the plugin deletes it.

## The Windows of a WSL

When the test says that the host is a WSL, **Show its Windows too** is under what it found. It is off until you turn it on. Afterwards it is **Show its Windows**, in the options of the WSL's page, and **Its Windows**, under the WSL in **Settings > Hosts**: you take it out in either.

- **It is one more host**, under its WSL in the same card. It is called Windows until you rename it, and has the whole computer: all of its memory, its disks, its battery and the processes of Windows. A GPU that both can see is shown by the WSL.
- **Nothing is installed or changed on it.** The WSL starts the PowerShell that Windows already has, over a second connection of your own `ssh`, and it ends with that connection.
- **It costs more than the WSL**, so it is only for who asks for it. On a desktop with 16 threads that PowerShell takes about 150 MB of memory. With no panel open it uses the processor for 0.2 seconds in every minute, and with one that reads every 2 seconds, for 0.8. On this computer there is one more `ssh`, of some 9 MB.
- **If it cannot be read, its WSL goes on as it was**, and the line of that Windows says why: the WSL does not let Windows programs start (`[interop]` in its `/etc/wsl.conf`), the drive `C:` is not at `/mnt/c`, or PowerShell is not allowed there. When the WSL cannot be read either, the reason is that of the WSL.
- **One computer is there only once.** If that Windows is this computer, or is paired and has the plugin, it goes on being that one, and the option of the WSL says so. One that is paired without the plugin is not recognised, and is there twice.
- **Taking it out forgets it**, with the name you gave it and what it had moved each day. So does removing its WSL.

[src/ssh-scripts.ts](../src/ssh-scripts.ts) is the script, and [src/programs.ts](../src/programs.ts) lists what it runs on the host.
