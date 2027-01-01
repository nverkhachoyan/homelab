#!/usr/bin/env python3
"""Draws docs/topology-light.svg and docs/topology-dark.svg for the README.

Edit the labels below, then run: python3 docs/topology.py
This repo is public: leave out IP addresses, domains and Wi-Fi names.
"""

from html import escape
from pathlib import Path

WIDTH, HEIGHT = 1200, 876
FONT = "-apple-system,BlinkMacSystemFont,Segoe UI,Helvetica,Arial,sans-serif"

THEMES = {
    "dark": {
        "bg": "#0d1117", "panel": "#151b23", "card": "#1f2630", "line": "#303a46",
        "text": "#f0f3f6", "sub": "#9aa7b4",
        "blue": "#58a6ff", "orange": "#f0a050", "green": "#4cc38a", "purple": "#b392f0",
    },
    "light": {
        "bg": "#ffffff", "panel": "#f6f8fa", "card": "#ffffff", "line": "#d0d7de",
        "text": "#1f2328", "sub": "#59636e",
        "blue": "#0969da", "orange": "#b85c00", "green": "#1a7f4b", "purple": "#7a4fd0",
    },
}

NODES = [
    ("zeus", ["k3s VM", "UPS monitoring"], "green"),
    ("poseidon", ["Frigate VM", "Camera recording"], "purple"),
    ("athena", ["Backup Server", "Nightly VM backups"], "purple"),
    ("hera", ["akademos VM", "General purpose"], "purple"),
    ("apollo", ["No VMs", "Spare capacity"], "purple"),
]
K3S = [
    ("Platform", ["Traefik, MetalLB", "cloudflared"]),
    ("Sign-in", ["Pocket ID", "Passkeys only"]),
    ("Automation", ["Homelab Hub", "Mosquitto (MQTT)"]),
    ("Data", ["PostgreSQL", "Nightly dumps"]),
]
MEDIA = [
    ("Jellyfin", "Streaming"), ("Jellyseerr", "Requests"), ("Radarr", "Movies"),
    ("Sonarr", "TV shows"), ("Prowlarr", "Indexers"), ("Decypharr", "Cloud files"),
]


class Drawing:
    def __init__(self, colors):
        self.c = colors
        self.out = []

    def box(self, x, y, w, h, fill="panel", stroke="line", r=12, width=1, dash=""):
        dashed = f' stroke-dasharray="{dash}"' if dash else ""
        self.out.append(
            f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{self.c[fill]}"'
            f' stroke="{self.c[stroke]}" stroke-width="{width}"{dashed}/>'
        )

    def text(self, x, y, label, size=12, color="sub", weight=400, anchor="start"):
        self.out.append(
            f'<text x="{x}" y="{y}" font-size="{size}" font-weight="{weight}"'
            f' fill="{self.c[color]}" text-anchor="{anchor}">{escape(label)}</text>'
        )

    def title(self, x, y, label, accent):
        self.out.append(
            f'<rect x="{x}" y="{y - 9}" width="8" height="8" rx="2" fill="{self.c[accent]}"/>'
        )
        self.text(x + 16, y, label, 14, "text", 600)

    def card(self, x, y, w, h, title, lines, accent):
        self.box(x, y, w, h, "card", r=9)
        self.title(x + 14, y + 24, title, accent)
        for i, line in enumerate(lines):
            self.text(x + 14, y + 47 + i * 19, line, 12.5)

    def panel(self, x, y, w, h, title, note=""):
        self.box(x, y, w, h)
        self.text(x + 18, y + 28, title, 15, "text", 600)
        if note:
            self.text(x + w - 18, y + 28, note, anchor="end")

    def arrow(self, path, color, dash="", both_ends=False):
        dashed = f' stroke-dasharray="{dash}"' if dash else ""
        start = f' marker-start="url(#{color})"' if both_ends else ""
        self.out.append(
            f'<path d="{path}" fill="none" stroke="{self.c[color]}" stroke-width="2"{dashed}'
            f'{start} marker-end="url(#{color})"/>'
        )


def draw(colors):
    d = Drawing(colors)
    d.out.append(
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {WIDTH} {HEIGHT}" role="img"'
        f' aria-labelledby="title" font-family="{FONT}"><title id="title">Homelab topology</title><defs>'
    )
    for name in ("blue", "orange", "green"):
        d.out.append(
            f'<marker id="{name}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7"'
            f' markerHeight="7" orient="auto-start-reverse">'
            f'<path d="M1 1 9 5 1 9z" fill="{colors[name]}"/></marker>'
        )
    d.out.append("</defs>")
    d.box(0.5, 0.5, WIDTH - 1, HEIGHT - 1, "bg", r=16)

    # Internet and router
    d.card(40, 40, 240, 76, "Internet", ["Phones and browsers, anywhere"], "blue")
    d.card(340, 40, 240, 76, "Cloudflare", ["Public addresses and Tunnel"], "blue")
    d.card(340, 186, 240, 76, "Dream Router 7", ["Routing, Wi-Fi and firewall"], "blue")
    d.arrow("M280 78H334", "blue")
    d.arrow("M460 116V180", "blue", "6 5", both_ends=True)
    d.text(474, 153, "Tunnel, opened from inside")
    d.arrow("M460 262V316", "blue")
    d.text(474, 294, "Main network")
    d.arrow("M580 236H1000V316", "blue")
    d.text(1012, 294, "Main network")
    d.arrow("M580 212H1182V730H1166", "orange", "6 5")
    d.text(1170, 203, "IoT network", anchor="end")

    # Proxmox
    d.panel(40, 322, 820, 172, "Proxmox cluster", "5 nodes, managed with OpenTofu and Ansible")
    for i, (name, lines, accent) in enumerate(NODES):
        d.card(58 + i * 158, 370, 152, 100, name, lines, accent)
    d.arrow("M134 470V540", "green")
    d.text(148, 522, "runs on zeus")

    # k3s
    d.panel(40, 546, 820, 290, "k3s cluster", "Single node, default-deny network policies for apps")
    for i, (name, lines) in enumerate(K3S):
        d.card(58 + i * 198, 594, 190, 100, name, lines, "green")
    d.card(58, 706, 784, 112, "Media", [], "green")
    for i, (name, role) in enumerate(MEDIA):
        x = 72 + i * 127
        d.box(x, 746, 121, 56, r=7)
        d.text(x + 60.5, 770, name, 13, "text", 600, "middle")
        d.text(x + 60.5, 789, role, anchor="middle")

    # Smart home
    d.panel(900, 322, 260, 286, "Smart home")
    d.card(918, 366, 224, 66, "matter-pi", ["Matter server, Bluetooth"], "blue")
    d.card(918, 442, 224, 66, "hal9000", ["Bluetooth bridge"], "blue")
    d.card(918, 518, 224, 74, "Devices", ["Lights, blinds, climate, solar"], "blue")

    # Isolated IoT
    d.box(900, 636, 260, 200, stroke="orange", width=1.5, dash="6 5")
    d.text(918, 664, "Isolated IoT (VLAN)", 15, "text", 600)
    d.card(918, 680, 224, 66, "Smart devices", ["Cloud-connected gadgets"], "orange")
    d.text(918, 776, "Internet only", 13, "orange", 600)
    d.text(918, 796, "Can't start connections to", 12.5)
    d.text(918, 814, "the main network", 12.5)

    d.out.append("</svg>")
    return "\n".join(d.out) + "\n"


if __name__ == "__main__":
    for theme, colors in THEMES.items():
        Path(__file__).with_name(f"topology-{theme}.svg").write_text(draw(colors))
