# FUSE RIOT relay server

A small, dependency-free room relay for online play. It needs Node.js 24 or newer and only the files already in this repository; there is nothing to install.

Run it from the repository root:

```sh
node tools/relay/server.mjs
```

The default port is `8787`. Choose another port with the first argument or `PORT`:

```sh
node tools/relay/server.mjs 9000
PORT=9000 node tools/relay/server.mjs
```

On startup it prints the listening port and the current room and connection counts. It stores nothing, writes no files, and never logs room codes, IP addresses, messages or close reasons. Stop it with `Ctrl+C`; connected players receive a normal "going away" close.

## Play on one player's computer (home network)

1. Start the relay on one player's computer as shown above. That computer hosts the room.
2. Find that computer's LAN address:
   - Linux: `hostname -I` or `ip -4 addr show`
   - macOS: `ipconfig getifaddr en0` (use `en1` if `en0` is not the active network)
   - Windows: `ipconfig`, then read the IPv4 Address of the active adapter
3. Open the relay TCP port (default `8787`) in the host computer's firewall so the other players can reach it:
   - Linux with ufw: `sudo ufw allow 8787/tcp`
   - Windows: add an inbound rule for TCP port `8787` in Windows Defender Firewall
   - macOS: allow incoming connections for Node when prompted, or add the port in the firewall settings
4. On the other players' computers, enter the host's LAN address as the relay address, for example `ws://192.168.1.20:8787`. The host can use `ws://localhost:8787` or the same LAN address.

Everyone must be on the same local network for a LAN address to work. To play across the internet, either forward TCP port `8787` on the host's router to the host's LAN address (and let players use the host's public address), or host the relay elsewhere as described below. Forwarding a plain `ws://` port over the internet is not encrypted; use the TLS setup for anything beyond a trusted home network.

## Host elsewhere behind TLS (`wss://`)

The relay itself speaks plain `ws://`. Put it behind a reverse proxy that terminates TLS and forwards to `127.0.0.1:8787`, and give players the `wss://` address, for example `wss://relay.example.com`.

An HTTPS page **cannot** open a `ws://` connection: browsers block it as mixed content. If the game page is served over `https://`, its relay address must use `wss://` too.

Example with Caddy (obtains and renews certificates automatically):

```caddyfile
relay.example.com {
    reverse_proxy 127.0.0.1:8787
}
```

Example with Nginx:

```nginx
server {
    listen 443 ssl http2;
    server_name relay.example.com;

    ssl_certificate     /etc/letsencrypt/live/relay.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/relay.example.com/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:8787;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_read_timeout 3600s;
    }
}
```

Point the DNS name at the host, open TCP port `443` in its firewall, and keep port `8787` closed to the outside so players go through the TLS proxy. Players then enter `wss://relay.example.com` as the relay address.

### Warning about proxies and shared addresses

The relay limits failed joins to **10 wrong room codes per minute per address**. A proxy hides the players' individual addresses: every player connects from the proxy's address, so all players share one counter. Ten wrong or mistyped codes in a minute — from anyone — will make the relay answer `wait` to everyone else's joins until the minute passes. Creating a new room is still allowed, but joining an existing room is blocked. The relay uses the connection's source address directly and does not read forwarded-address headers. For a small group, the direct LAN setup avoids this shared-address problem; if you host behind a proxy, tell players to enter room codes carefully.

## What the relay enforces

Rooms hold at most 4 peers and 4 seats total, there can be at most 200 rooms and 800 connections, and messages are limited to 16 KiB and a steady rate. A player must say hello within 10 seconds, messages are validated against the network contract, and empty rooms expire after 5 minutes. All of this is handled by the pure room manager in `rooms.mjs`; `server.mjs` only connects sockets, timers and shutdown.
