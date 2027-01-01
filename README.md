# Homelab

Single-node k3s media & automation cluster on Proxmox.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/topology/topology-dark.svg">
  <img alt="Homelab topology: internet traffic reaches a single-node k3s cluster through a Cloudflare Tunnel and the router. The router connects the main network, with five Proxmox nodes and smart home devices, and an isolated IoT network." src="docs/topology/topology-light.svg">
</picture>

## Hub

The dashboard I run the house from, on the web and as an iOS app. Code and setup are in [apps/hub](apps/hub/README.md).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/hub-web-dark.webp">
  <img alt="Hub overview on the web: front gate camera and lock, thermostat, scent, lights, blinds, solar and tasks." src="docs/screenshots/hub-web-light.webp">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/hub-ios-dark.webp">
  <img alt="Hub on an iPhone: the Overview, Devices, Solar and System tabs." src="docs/screenshots/hub-ios-light.webp">
</picture>

<sub>Demo data. Camera photo from [Pexels](https://www.pexels.com/photo/empty-walkway-between-shrubs-under-shiny-garland-4917106/).</sub>

## Layout

- `ansible/` — Ansible playbooks for Proxmox nodes, guest VMs (Frigate), and the Raspberry Pi (Matter, gate lock)
- `apps/hub/` — TypeScript home dashboard and automation hub built from plugins (Alexa, Frigate, thermostat, solar, backups and more), see [its README](apps/hub/README.md)
- `kubernetes/` — k3s platform (`metallb`, `traefik`, `cloudflared`, `intel-gpu-plugin`), workloads (`data`, `auth`, `media`, `automation`), and deploy scripts
- `proxmox/` — OpenTofu VM definitions and PCI hardware mappings
- `docs/architecture.md` — Compact overview of the stack, storage, networking, and endpoints
- `docs/topology/` — Source for the diagram above; edit `topology.d2` and run `docs/topology/render.sh` (needs [D2](https://d2lang.com))

## Quickstart

Requires `kubectl`, `helm`, and cluster secrets in `kubernetes/.env` (see `kubernetes/.env.example`, loaded automatically with `direnv` or by `apply_secrets.sh`). `kubeconform` is optional for `validate.sh` (it warns and skips schema validation if missing). Each tool directory (`kubernetes/`, `proxmox/`, `ansible/`, `apps/hub/plugins/gate-lock/relay/`) has its own `.env.example` and `.envrc`; see the root `.env.example` for an index.

```sh
kubernetes/scripts/apply_secrets.sh
kubernetes/scripts/validate.sh
kubernetes/scripts/deploy.sh
```

On a first deploy, `deploy.sh` starts Pocket ID but times out waiting for `hub`. Register the hub client and create an API key in Pocket ID, set `HUB_OIDC_CLIENT_ID`, `HUB_OIDC_CLIENT_SECRET`, and `POCKET_ID_API_KEY` in `kubernetes/.env`, then re-run `apply_secrets.sh` and `deploy.sh`.

See [docs/architecture.md](docs/architecture.md) for stack details, [proxmox/README.md](proxmox/README.md) for OpenTofu, [ansible/README.md](ansible/README.md) for Ansible, and [kubernetes/workloads/decypharr/README.md](kubernetes/workloads/decypharr/README.md) for Real-Debrid setup.

## License

[MIT](LICENSE). Third-party logos in `docs/topology/icons/`, the camera photo in `docs/screenshots/` and bundled agent skills in `.agents/skills/` keep their own licenses.
