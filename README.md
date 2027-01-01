# Homelab Cluster

Single-node k3s media & automation cluster on Proxmox.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/topology/topology-dark.svg">
  <img alt="Homelab topology: internet traffic reaches a single-node k3s cluster through a Cloudflare Tunnel and the router. The router connects the main network, with five Proxmox nodes and smart home devices, and an isolated IoT network." src="docs/topology/topology-light.svg">
</picture>

## Layout

- `ansible/` — Ansible playbooks for Proxmox nodes, guest VMs (Frigate), and the Raspberry Pi (Matter, gate lock)
- `apps/hub/` — TypeScript home dashboard and automation hub built from plugins (Alexa, Frigate, thermostat, solar, backups and more), see [its README](apps/hub/README.md)
- `kubernetes/` — k3s platform (`metallb`, `traefik`, `cloudflared`, `intel-gpu-plugin`), workloads (`media`, `automation`), and deploy scripts
- `proxmox/` — OpenTofu VM definitions and PCI hardware mappings
- `docs/architecture.md` — Compact overview of the stack, storage, networking, and endpoints
- `docs/topology/` — Source for the diagram above; edit `topology.d2` and run `docs/topology/render.sh` (needs [D2](https://d2lang.com))

## Quickstart

Requires `kubectl`, `helm`, `kubeconform`, and secrets loaded via `.env` (see `.env.example`, loaded automatically with `direnv`).

```sh
kubernetes/scripts/apply_secrets.sh
kubernetes/scripts/validate.sh
kubernetes/scripts/deploy.sh
```

See [docs/architecture.md](docs/architecture.md) for stack details, [proxmox/README.md](proxmox/README.md) for OpenTofu, [ansible/README.md](ansible/README.md) for Ansible, and [kubernetes/workloads/decypharr/README.md](kubernetes/workloads/decypharr/README.md) for Real-Debrid setup.

## License

[MIT](LICENSE). Third-party logos in `docs/topology/icons/` and bundled agent skills in `.agents/skills/` keep their own licenses.
