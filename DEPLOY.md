# Putting Poker Room online (Hong Kong server)

This guide gets the game running at `https://your-domain` on a Hong Kong server, so friends in mainland China and anywhere else can play. It takes about 30 minutes, most of it waiting for the server and the domain.

What you end up with:

- **The app:** it runs as a service and starts by itself after a reboot or a crash.
- **HTTPS:** handled by Caddy, which gets and renews the certificate automatically.
- **Backups:** a copy of the database every night at 04:00 Hong Kong time, keeping the last 14.
- **Firewall:** only SSH, HTTP and HTTPS are open.

Why Hong Kong:

- **No filing needed:** servers in mainland China need an ICP filing; Hong Kong ones don't.
- **Reachable from both sides:** Hong Kong is usually fast from the mainland and from overseas.
- **No blocked services:** the app loads nothing from Google or other services that are blocked in China.

---

## 1. Rent a Hong Kong server

Any provider works if you can choose the **Hong Kong** region and **Ubuntu 24.04** (22.04 is fine too). Good choices for mainland players:

- **Tencent Cloud Lighthouse, Hong Kong region:** cheap, good routes to the mainland.
- **Alibaba Cloud (Aliyun International), Hong Kong region:** Simple Application Server or ECS.
- **Providers that sell "CN2 GIA" lines in Hong Kong:** the best routes to the mainland, and usually pricier.

Size: **1 vCPU and 1-2 GB of memory** is plenty for a home game (one game uses very little). Expect roughly US$5-15 a month; prices change, so check the provider's page.

When the server is ready, note its **public IP address** and the **root password** (or add your SSH key).

> **Important: open ports 80 and 443 in the provider's own firewall.** Tencent and Alibaba call it "Firewall" or "Security group". The setup script also turns on the server's own firewall, but the provider's comes first. If 80 and 443 stay closed there, HTTPS cannot be set up.

## 2. Get a domain and point it at the server

1. Buy a domain from any registrar (Cloudflare, Namecheap, Porkbun, Alibaba Cloud…). A plain `.com` is a safe choice in China.
2. In the domain's DNS settings, add an **A record**:
   - **Name:** `poker` (for `poker.your-domain.com`) or `@` (for the bare domain).
   - **Value:** your server's IP address.
3. **If your DNS is on Cloudflare, set the record to "DNS only" (grey cloud), not "Proxied".** Cloudflare's proxy is often slow or unreliable from mainland China.

Check that the domain has reached the server (it can take a few minutes):

```powershell
nslookup poker.your-domain.com
```

The answer should show your server's IP.

## 3. Check you can log in to the server

From PowerShell on your PC (Windows 10 and 11 have `ssh` built in):

```powershell
ssh root@YOUR_SERVER_IP
```

Type `yes` the first time, then the root password. Type `exit` to leave.

Optional, recommended: log in with a key instead of a password. You only need to do this once:

```powershell
ssh-keygen -t ed25519
```
```powershell
type $env:USERPROFILE\.ssh\id_ed25519.pub | ssh root@YOUR_SERVER_IP "mkdir -p ~/.ssh && cat >> ~/.ssh/authorized_keys"
```

## 4. Install the game (one command)

On your PC, in the `poker-room` folder, run this with your own IP and domain:

```powershell
.\deploy\push.ps1 -Server root@YOUR_SERVER_IP -Domain poker.your-domain.com
```

On Tencent Lighthouse the login user is `ubuntu`, not `root`: use `-Server ubuntu@YOUR_SERVER_IP` (here and in the commands below; add `sudo` in front of commands run on the server). The script then installs with `sudo`.

This copies the committed code to the server and runs `deploy/setup.sh` there, which does the following:

- **Software:** installs Node.js 24 and Caddy.
- **App account:** creates a `poker` user that has no login.
- **Build:** installs the app and builds the web pages.
- **Host password:** creates a random one and saves it in `/etc/poker-room.env`.
- **Services:** starts the game service and the nightly backup timer.
- **HTTPS:** sets up Caddy for your domain, which fetches the certificate.
- **Firewall:** allows only SSH, HTTP and HTTPS.

At the end it prints **your host password**. You can read it again any time:

```powershell
ssh root@YOUR_SERVER_IP "grep HOST_PASSWORD /etc/poker-room.env"
```

If PowerShell refuses to run the script ("running scripts is disabled"), allow it for this window only and try again:

```powershell
Set-ExecutionPolicy -Scope Process Bypass
```

## 5. Play

1. Open `https://poker.your-domain.com`, enter the host password, and create a game.
2. Send the **player link** to your friends (WeChat, etc.).
3. Keep the **admin link** to yourself. It controls the game and shows every card.

WeChat: links to sites WeChat doesn't know may open on a warning page ("如需浏览，请长按网址复制后使用浏览器访问"). If that happens, tap **···** and choose "在浏览器中打开" (open in browser), or copy the link into Safari or Chrome. The game also works inside WeChat's own browser when the link opens normally.

### Your own title, logo and room name

The felt shows placeholders until you set your branding. Copy your logo to the server (from PowerShell on your PC):

```powershell
scp .\my-logo.png root@YOUR_SERVER_IP:/var/lib/poker-room/felt-logo.png
```

Then on the server add these lines to `/etc/poker-room.env` (with `nano /etc/poker-room.env`) and run `systemctl restart poker-room`:

```
FELT_TITLE=FRIDAY NIGHT POKER
FELT_LOGO=/var/lib/poker-room/felt-logo.png
ROOM_NAME=ACES
```

Use `FELT_LOGO=none` for a title without an image. To change the logo later, copy a new file over the old one; no restart is needed.

## 6. Check it works from mainland China

Before game night, test from China:

- **[itdog.cn](https://www.itdog.cn/http/):** HTTP test from many cities and networks in China. Enter `https://poker.your-domain.com`.
- **[17ce.com](https://www.17ce.com/)** or **[ping.chinaz.com](https://ping.chinaz.com/):** similar tests.
- **A friend:** ask a friend in China to open the player link on mobile data and on home Wi-Fi.

Green results with response times under about 200 ms are good. If many places time out, see Troubleshooting below.

## 7. Streaming with OBS

Add a **Browser Source** in OBS:

- **URL:** your admin link with `&stream=1` on the end, for example `https://poker.your-domain.com/admin/abcd2345?key=YOUR_KEY&stream=1`.
- **Width / height:** 1920 × 1080 (or your canvas size).

Stream view shows only the table, every player's cards and the win chances. The page removes the key from its own address once loaded, but the key is still in the OBS source settings, so don't show the OBS settings on stream. Add any stream delay in OBS.

Run the game from the normal admin link in your own browser (approvals, settings, Pause).

## 8. Updating to a newer version

Commit your changes, then:

```powershell
.\deploy\push.ps1 -Server root@YOUR_SERVER_IP
```

Restarting cancels a hand that is being played (chips go back to before it) and pauses running games. Update between sessions, or press **Resume** in the admin view afterwards.

## 9. Backups

A copy is made every night in `/var/lib/poker-room/backups/` (the last 14 days). To make one now:

```powershell
ssh root@YOUR_SERVER_IP "systemctl start poker-backup && ls -l /var/lib/poker-room/backups"
```

To download a copy to your PC:

```powershell
scp root@YOUR_SERVER_IP:/var/lib/poker-room/backups/poker-2026-11-30.db .
```

To restore a backup, log in with `ssh root@YOUR_SERVER_IP` first, then:

```bash
systemctl stop poker-room
cp /var/lib/poker-room/backups/poker-2026-11-30.db /var/lib/poker-room/data/poker.db
rm -f /var/lib/poker-room/data/poker.db-wal /var/lib/poker-room/data/poker.db-shm
chown poker:poker /var/lib/poker-room/data/poker.db
systemctl start poker-room
```

## 10. Everyday commands (on the server)

| What | Command |
|---|---|
| Is it running? | `systemctl status poker-room` |
| Live log | `journalctl -u poker-room -f` |
| Restart | `systemctl restart poker-room` |
| Change host password or branding | edit `/etc/poker-room.env` with `nano`, then `systemctl restart poker-room` |
| HTTPS / Caddy log | `journalctl -u caddy -n 50` |
| Next backup time | `systemctl list-timers poker-backup` |

## Troubleshooting

**The site does not open, or the browser says the certificate is not valid.**
- **DNS:** check that `nslookup` shows your server's IP.
- **Ports:** check that ports 80 and 443 are open in the provider's firewall (security group).
- **Caddy's log:** run `journalctl -u caddy -n 50` and look for errors.
- **Wait:** the certificate is fetched within a minute of everything being right.

**"502 Bad Gateway".** The game service is not running. Run `systemctl status poker-room` and `journalctl -u poker-room -n 50`.

**Slow or unreachable from China, fine elsewhere.**
- **Cloudflare:** make sure Cloudflare (if used) is on "DNS only".
- **Routing:** some cheap Hong Kong servers route mainland traffic badly. itdog.cn shows which networks (China Telecom / Unicom / Mobile) struggle.
- **Better line:** a provider with CN2 GIA or "optimized for mainland" routes usually fixes it.

**Players keep reconnecting on mobile.** The app falls back to slower plain web requests when WebSockets fail, and keeps each player's seat, so short drops are harmless. If it happens all the time, test the route as in step 6.

**Forgot the admin link.**
- **Start page:** sign in with the host password to see every game on the server, with its admin link.
- **Otherwise:** create a new game.
