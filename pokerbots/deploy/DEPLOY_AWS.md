# Putting PokerBots on AWS

This takes about 45 minutes the first time. It ends with the site live at
**https://pokerbots.columbiaquantgroup.com**.

You need:

* an AWS account with a card on file
* access to **Squarespace Domains** for columbiaquantgroup.com (to add one DNS record)
* the Terminal app on your Mac, opened in the `cqg-website` folder

Prices are approximate us-east-1 on-demand rates. Check the price shown in the
console before launching.

---

## 0. Check your vCPU limit first (do this before anything else)

New AWS accounts are often capped at **5 vCPUs**, and the recommended server
has 8. If you're capped, launching fails with a "vCpuLimitExceeded" error.

1. In the AWS console, set the region (top right) to **US East (N. Virginia) us-east-1**.
2. Search for **Service Quotas** → **AWS services** → **Amazon Elastic Compute Cloud (Amazon EC2)**.
3. Search for **Running On-Demand Standard (A, C, D, H, I, M, R, T, Z) instances**.
4. If the **Applied quota value** is under 8, click **Request increase at account level**, enter **16**, and submit.

Increases are often approved within minutes, but some take a day. While you wait, you can do
every step below on a **c7i.xlarge** (4 vCPUs, 8 GB) instead. That's fine for setup and a
rehearsal. Switch to the bigger size before the event (see "Changing the size" at the end).

## 1. Set a spending alert (2 minutes, recommended)

Search for **Billing and Cost Management** → **Budgets** → **Create budget** → **Use a template** →
**Monthly cost budget**. Set it to $50 and enter your email. AWS emails you if spending heads past that.

## 2. Launch the server

Search for **EC2** → **Instances** → **Launch instances**. Fill in the form:

| Field | Value |
|---|---|
| Name | `pokerbots` |
| Application and OS image | **Ubuntu** → **Ubuntu Server 24.04 LTS**, architecture **64-bit (x86)** |
| Instance type | **c7i.2xlarge** (8 vCPUs, 16 GB, about $0.36/hour). If your quota isn't raised yet, use **c7i.xlarge**. |
| Key pair | **Create new key pair** → name `pokerbots`, type **ED25519**, format **.pem** → **Create**. A file `pokerbots.pem` downloads. |
| Network settings | Tick **Allow SSH traffic from** and change it to **My IP**. Tick **Allow HTTPS traffic from the internet** and **Allow HTTP traffic from the internet**. |
| Configure storage | Change **8** GiB to **30** GiB, type **gp3** |

Click **Launch instance**.

Then move the key somewhere safe and lock it down. SSH refuses keys that other users can read:

```bash
mkdir -p ~/.ssh && mv ~/Downloads/pokerbots.pem ~/.ssh/ && chmod 400 ~/.ssh/pokerbots.pem
```

## 3. Give it a permanent IP address (Elastic IP)

An EC2 server gets a **new IP every time it's stopped and started**, which would break the
DNS record. An Elastic IP stays fixed.

1. **EC2** → **Elastic IPs** (left menu, under Network & Security) → **Allocate Elastic IP address** → **Allocate**.
2. Select the new address → **Actions** → **Associate Elastic IP address** → choose the `pokerbots` instance → **Associate**.
3. Copy the address, for example `3.94.12.34`. The rest of this guide calls it `IP`.

It costs about $0.005/hour while it exists. Release it after the event (step 9).

## 4. Point the subdomain at the server

In **Squarespace Domains**:
1. Go to columbiaquantgroup.com, then **DNS**, then **DNS Settings**, then **Custom Records**.
2. Click **Add record** and enter:

| Host | Type | TTL | Data |
|---|---|---|---|
| `pokerbots` | `A` | 5 min | `IP` |

Don't change any other record, because they run the main website.

Check it from your Mac. It can take from a few minutes to an hour to show up:

```bash
dig +short pokerbots.columbiaquantgroup.com     # should print IP
```

You can carry on with the next steps while you wait.

## 5. Copy the code up and run setup

From the `cqg-website` folder on your Mac (replace `IP`):

```bash
ssh -i ~/.ssh/pokerbots.pem ubuntu@IP 'echo connected'       # type "yes" the first time

rsync -av --exclude data --exclude __pycache__ --exclude .venv \
  -e "ssh -i ~/.ssh/pokerbots.pem" --rsync-path="sudo rsync" \
  pokerbots/ ubuntu@IP:/opt/pokerbots/

ssh -i ~/.ssh/pokerbots.pem ubuntu@IP 'sudo bash /opt/pokerbots/deploy/setup.sh'
```

The setup takes about 5 minutes. It does the following:
* installs Docker, gVisor (the bot sandbox), Caddy (HTTPS) and Python
* builds the bot image
* checks that the sandbox has no network access
* starts the service and turns on the server's own firewall

It ends by printing **ADMIN PASSWORD: …**. Save that in your password manager.

Once `dig` shows your IP, open <https://pokerbots.columbiaquantgroup.com/healthz>. It should
show `{"ok":true,…}`. The first load can take about 10 seconds while Caddy gets the HTTPS
certificate. If it fails, check that the security group allows HTTP (port 80), because Caddy
needs it to get the certificate.

## 6. Test the sandbox on the real server

```bash
ssh -i ~/.ssh/pokerbots.pem ubuntu@IP
cd /opt/pokerbots
sudo -u pokerbots PB_BACKEND=docker .venv/bin/python sim.py --bots 30 --minutes 5
sudo -u pokerbots PB_BACKEND=docker .venv/bin/python sim.py --bots 24 --adversarial --minutes 3
```

Both runs must end in **PASS**. The second run adds the hostile bots: fork bomb, memory hog,
network probe, process killer, and so on. In their log output you want "blocked", "denied" and
"read-only". You should never see "NETWORK REACHABLE", "READ /var/lib…" or "WROTE OWN FILE".
If anything fails, copy the output to me.

## 7. Dress rehearsal

Switch to the short-timer schedule:

```bash
sudo sed -i 's#^PB_SCHEDULE=.*#PB_SCHEDULE=/opt/pokerbots/schedules/rehearsal.yaml#' /etc/pokerbots.env
sudo systemctl restart pokerbots
```

On your Mac, fill it with sample teams:

```bash
cd pokerbots
.venv/bin/python demo.py --url https://pokerbots.columbiaquantgroup.com --password 'ADMIN-PASSWORD' --teams 30
```

Put `/tv` on the big screen and step through every phase from `/admin`. When you're done, wipe
the rehearsal data and switch to the real schedule:

```bash
sudo systemctl stop pokerbots
sudo rm -rf /var/lib/pokerbots/pokerbots.db* /var/lib/pokerbots/bots/*
sudo sed -i 's#^PB_SCHEDULE=.*#PB_SCHEDULE=/opt/pokerbots/schedules/two_day.yaml#' /etc/pokerbots.env   # or case_2h.yaml
sudo systemctl start pokerbots
```

## 8. Event day

Event day is the same as section 6 of `DEPLOY.md`:
* `/tv` goes on the big screen.
* Create teams in `/admin` and generate one personal code per participant. Copy the codes when generated.
* Teams sign in at the main address.

Between Day 1 and Day 2 you can leave the server running (about $9 for 24 hours). You can also
**Stop** it overnight from **EC2 → Instances → Instance state → Stop** and **Start** it in the
morning. The Elastic IP keeps the address the same, and standings are saved on disk.

## 9. After the event

1. In `/admin`, click **Export CSV**.
2. Optional, to keep the hand histories: **EC2 → Instances → select → Actions → Image and templates → Create image**. Storing it costs about $1.50/month.
3. **Instance state → Terminate instance**.
4. **Elastic IPs → select → Actions → Release Elastic IP address**. If you skip this, it keeps billing.
5. Delete the `pokerbots` DNS record in Squarespace.
6. Check **Billing → Bills** a day later to confirm nothing is still running.

---

### Changing the size later (for example, c7i.xlarge → c7i.2xlarge once your quota is raised)

1. **Instance state → Stop**.
2. **Actions → Instance settings → Change instance type** → pick the new type → **Apply**.
3. **Instance state → Start**.

The Elastic IP, data and setup all stay as they were.

### Updating the code

Run the same `rsync` and `setup.sh` commands from step 5 again. It's safe to re-run and keeps all data.

### Troubleshooting

```bash
ssh -i ~/.ssh/pokerbots.pem ubuntu@IP
sudo journalctl -u pokerbots -f          # live server log
sudo systemctl restart pokerbots         # standings survive restarts
sudo docker ps --filter name=pb-         # one container per running bot
sudo docker stats --no-stream            # CPU and memory per bot
```

* **You can't SSH in any more:** your home or venue IP probably changed, and the security group only allows the old one. Go to **EC2 → Security Groups → the group for pokerbots → Edit inbound rules**, and set the SSH rule's source to **My IP** again.
* **The site won't load:** check `dig` (step 4), that the security group allows ports 80 and 443, and `sudo systemctl status caddy`.
* **Every bot shows "Bot failed":** run `sudo docker run --rm --runtime=runsc pokerbots-bot python -c 1`. If gVisor is the problem, set `PB_DOCKER_RUNTIME=` (empty) in `/etc/pokerbots.env` and restart. This falls back to Docker's normal runtime, which still has no network and is still capped, but gives weaker isolation.
