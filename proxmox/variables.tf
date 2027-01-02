# The endpoint default is a non-secret LAN address; credentials and host-specific
# identifiers stay in environment variables (see .env.example).
variable "proxmox_endpoint" {
  description = "Proxmox API endpoint. Credentials are provided by PROXMOX_VE_API_TOKEN."
  type        = string
  default     = "https://192.168.1.11:8006/"
}

variable "proxmox_insecure" {
  description = "Skip verification of the Proxmox API certificate. See README.md for trusting the cluster CA instead."
  type        = bool
  default     = false
}

variable "proxmox_ssh_username" {
  description = "SSH username used by provider operations that need node file access."
  type        = string
  default     = "root"
}

variable "proxmox_ssh_agent" {
  description = "Use the local SSH agent for provider SSH operations."
  type        = bool
  default     = true
}

variable "default_ssh_public_key" {
  description = "Default cloud-init SSH public key for Linux VMs (set via TF_VAR_default_ssh_public_key)."
  type        = string
  default     = null
}

variable "k3s_dns_domain" {
  description = "Cloud-init DNS search domain for k3s-server-01 (set via TF_VAR_k3s_dns_domain)."
  type        = string
  default     = null
}
