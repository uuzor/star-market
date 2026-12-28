# VPS deployment

This is the Docker Compose runtime for a single VPS. Octopus Deploy can drive
the deployment once it has an SSH target; Octopus itself is not the runtime.

## What runs

| Service | Purpose |
| - | - |
| `web` | Caddy serving the built frontend and proxying `/api` |
| `api` | FastAPI indexer API |
| `sync` | Soroban event indexer |
| `keeper` | Curator/relay/settlement worker |
| `db` | PostgreSQL with a persistent volume |

Caddy obtains TLS certificates automatically when `DOMAIN` resolves to the VPS
and ports 80/443 are open.

## VPS requirements

- Ubuntu 24.04 or Debian 12
- 2 vCPU, 4 GB RAM, 40 GB disk minimum
- Docker Engine and the Compose plugin
- A DNS `A` record for `DOMAIN` pointing at the VPS public IP
- Inbound TCP 80 and 443; keep SSH restricted to your IP

## First deploy

On the VPS:

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl git
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker "$USER"
```

Log out and back in, then:

```bash
sudo mkdir -p /opt/star-market
sudo chown "$USER":"$USER" /opt/star-market
git clone https://github.com/uuzor/star-market.git /opt/star-market
cd /opt/star-market
git checkout add-star-market-stack
cp deploy/env.production.example .env.production
cp deploy/env.keeper.example .env.keeper
chmod 600 .env.production .env.keeper
```

Edit `.env.production` before starting:

- Set `DOMAIN` and `PUBLIC_ORIGIN`.
- Set a long alphanumeric `POSTGRES_PASSWORD`.
- Set the same password in `DATABASE_URL`.
- Leave `KEEPER_STATE_PATH=/state/keeper-state.json`; Compose mounts the
  persistent `keeper_state` volume there.

Edit `.env.keeper`:

- Set `KEEPER_EVM_PRIVATE_KEY` and `KEEPER_STELLAR_SECRET` to dedicated testnet
  keys.
- Do not put these keys in `.env.production`; the API and sync containers do not
  receive `.env.keeper`.

Start:

```bash
docker compose --env-file .env.production up -d --build
docker compose --env-file .env.production ps
docker compose --env-file .env.production logs -f api web
curl -fsS http://127.0.0.1/api/health
```

Open `https://<DOMAIN>/` after DNS and TLS are ready.

## Updates

```bash
cd /opt/star-market
bash deploy/vps-deploy.sh
```

The script pulls the current branch, rebuilds changed images, restarts the
stack, and waits for `/api/health`.

## Octopus Deploy

Create these resources in the Octopus `Default` space:

1. Environment `Production`.
2. An SSH deployment target for the VPS with the `star-market-vps` role.
3. Project `star-market` using the `Default Lifecycle`.
4. A script step that runs:

```bash
cd /opt/star-market
bash deploy/vps-deploy.sh
```

Octopus needs the VPS host, SSH username, and private key. The target should
have network access to the VPS on port 22.

## Operational checks

```bash
docker compose --env-file .env.production ps
docker compose --env-file .env.production logs --tail=100 sync keeper api
docker compose --env-file .env.production exec api python -m pm_indexer reconcile --all
```

`keeper_state` is a named Docker volume, so it survives container recreation.
`pgdata` is also a named volume; back it up before changing the database.
