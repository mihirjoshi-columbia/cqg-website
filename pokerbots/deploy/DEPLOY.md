# Putting PokerBots on pokerbots.columbiaquantgroup.com

This takes about 30 minutes the first time. You need:

* a DigitalOcean account with a card on file
* access to the DNS settings for **columbiaquantgroup.com**. Its nameservers are `ns-cloud-c*.googledomains.com`, so the DNS is managed in **Squarespace Domains** (which took over Google Domains). Whoever owns that account needs to log in.
* a Mac terminal

Do the setup **a few days before the event** so DNS and HTTPS have time to settle, and you can run a rehearsal.

---

## 1. Make an SSH key (skip if you already have `~/.ssh/id_ed25519.pub`)

```bash
ssh-keygen -t ed25519 -C "pokerbots"      # press Enter at every prompt
cat ~/.ssh/id_ed25519.pub                  # copy this whole line
```

## 2. Create the server (a "Droplet")

1. Sign up at <https://cloud.digitalocean.com> and add a payment method.
2. Click **Create → Droplets**.
3. **Region:** New York (NYC1 or NYC3), close to Columbia.
4. **Image:** Ubuntu **24.04 (LTS) x64**.
5. **Size:** pick the first of these that isn't greyed out. You're billed by the hour, only while the droplet exists.
   * **General Purpose: 8 vCPUs / 32 GB** (best; dedicated CPU, about $0.37/hour)
   * **CPU-Optimized: 8 vCPUs / 16 GB** (also dedicated, about $0.25/hour)
   * **Basic → Premium Intel or AMD: 8 vCPUs / 16 GB** (shared CPU, cheaper; fine for the rehearsal and very likely fine for the event)

   New accounts often can't pick the dedicated-CPU sizes at first. To unlock them, use **Support → Contact support → "Increase droplet limit"** and say you need one 8 vCPU General Purpose or CPU-Optimized droplet for an event. Requests are usually approved within a day.
6. **Authentication:** choose **SSH Key → New SSH Key**, paste the line from step 1, and give it a name.
7. **Hostname:** `pokerbots`.
8. Click **Create Droplet**. After about a minute it shows an **IPv4 address**, for example `164.90.1.2`. Copy it. The rest of this guide calls it `IP`.

### Using a different cloud provider

Any provider that gives you an **Ubuntu 24.04 virtual machine with a public IP and SSH access** works, for example Hetzner, AWS EC2 or Lightsail, Google Compute Engine, Azure, Vultr or Linode. Aim for 8 vCPUs and 16 GB or more. Container and serverless platforms (Vercel, Render, Heroku, Cloud Run) will **not** work, because the server has to start its own Docker containers.

There are two differences from DigitalOcean:

1. **Firewall.** AWS, Google Cloud and Azure have their own firewall in front of the VM. In the provider's console, allow inbound **TCP 22, 80 and 443**. On AWS that's the security group; on Google Cloud, tick "Allow HTTP/HTTPS traffic"; on Azure, use the network security group.
2. **Login user.** You log in as `ubuntu` (or your own username) rather than `root`, so step 4 becomes:

   ```bash
   rsync -av --exclude data --exclude __pycache__ --exclude .venv --rsync-path="sudo rsync" \
     pokerbots/ ubuntu@IP:/opt/pokerbots/
   ssh ubuntu@IP 'sudo bash /opt/pokerbots/deploy/setup.sh'
   ```

   For the later commands, `ssh ubuntu@IP` and put `sudo` in front of them.

## 3. Point the subdomain at the server

In **Squarespace Domains**:
1. Go to columbiaquantgroup.com, then **DNS**, then **DNS Settings**, then **Custom Records**.
2. Click **Add record** and enter:

| Host | Type | Priority | TTL | Data |
|---|---|---|---|---|
| `pokerbots` | `A` | – | 5 min | `IP` |

Don't touch any other record, because they run the main website.

Check it from your Mac. It can take from a few minutes to an hour to show up:

```bash
dig +short pokerbots.columbiaquantgroup.com     # should print IP
```

## 4. Copy the code up and run setup

From the `cqg-website` folder on your Mac:

```bash
rsync -av --exclude data --exclude __pycache__ --exclude .venv pokerbots/ root@IP:/opt/pokerbots/
ssh root@IP 'bash /opt/pokerbots/deploy/setup.sh'
```

The setup does the following:
* installs Docker, gVisor (the bot sandbox runtime), Caddy (HTTPS) and Python
* builds the bot image
* checks that the sandbox has no network access
* starts the service and turns on the firewall

It ends by printing **ADMIN PASSWORD: …**. Save that in your password manager.

Once DNS has updated, open <https://pokerbots.columbiaquantgroup.com/healthz>. It should show `{"ok":true,…}`. Caddy fetches the HTTPS certificate on the first visit, so the first load can take about 10 seconds.

## 5. Run a full rehearsal

Run this on the server first:

```bash
ssh root@IP
cd /opt/pokerbots
sudo -u pokerbots PB_BACKEND=docker .venv/bin/python sim.py --bots 30 --minutes 5
sudo -u pokerbots PB_BACKEND=docker .venv/bin/python sim.py --bots 24 --adversarial --minutes 3
```

Both runs must end in **PASS**. The second run adds the hostile bots: fork bomb, memory hog, network probe, process killer, and so on. In the log output for those bots, look for "blocked", "denied" and "read-only". You should never see "NETWORK REACHABLE", "READ /var/lib…" or "WROTE OWN FILE".

Next, do a dress rehearsal with short timers:

```bash
sed -i 's#^PB_SCHEDULE=.*#PB_SCHEDULE=/opt/pokerbots/schedules/rehearsal.yaml#' /etc/pokerbots.env
systemctl restart pokerbots
```

Open `/admin`, create 6–8 test teams, upload bots from `bots/house/` using two browsers, put `/tv` on the big screen, and step through every phase.

When you're done, switch to the real schedule and wipe the rehearsal data:

```bash
systemctl stop pokerbots
rm -rf /var/lib/pokerbots/pokerbots.db* /var/lib/pokerbots/bots/*
sed -i 's#^PB_SCHEDULE=.*#PB_SCHEDULE=/opt/pokerbots/schedules/two_day.yaml#' /etc/pokerbots.env   # or case_2h.yaml
systemctl start pokerbots
```

## 6. Event day

| | |
|---|---|
| Big screen | `https://pokerbots.columbiaquantgroup.com/tv` in full-screen Chrome (press F11 or ⌃⌘F) |
| Admin console | `/admin`. Create a team with one personal code per participant. Copy the codes when generated. To replace a lost code, revoke it and generate a new personal code. |
| Teams | `https://pokerbots.columbiaquantgroup.com` → sign in with code → download starter kit → upload |

Running each phase:
* **Start phase:** starts the clock.
* **Pause / Resume:** use these if something goes wrong in the room.
* **Add minutes:** use a negative number to cut time.
* **Advance:** ends the current phase and moves to the next.
* Adjust windows start the next phase on their own when the timer runs out.

Problems with a single team's bot:
* **Restart bot:** use this if the bot is stuck.
* **Roll back version:** returns the team to its last working version.
* **Grant +1 upload:** gives the team an extra update.
* **Disable:** removes a team that is breaking the rules.

## 7. After the event

1. In `/admin`, click **Export CSV** to download the results.
2. In DigitalOcean, open **Droplet → Snapshots → Take snapshot**. This keeps all hand histories for about $1/month.
3. Then **Destroy** the droplet to stop billing.
4. Delete the `pokerbots` DNS record.

## Troubleshooting

```bash
journalctl -u pokerbots -f            # live server log
systemctl restart pokerbots           # standings survive restarts
docker ps --filter name=pb-           # one container per running bot
docker stats --no-stream              # CPU and memory per bot
```

* **The site won't load:** check `dig` (step 3), then `systemctl status caddy`.
* **Every bot shows "Bot failed":** run `docker run --rm --runtime=runsc pokerbots-bot python -c 1`. If gVisor is the problem, set `PB_DOCKER_RUNTIME=` (empty) in `/etc/pokerbots.env` and restart. This falls back to Docker's normal runtime, which is still network-less and capped, but is a weaker isolation layer.
* **You updated the code:** run the same `rsync` and `setup.sh` again. It's safe to re-run and keeps the data.
