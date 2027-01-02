terraform {
  backend "s3" {
    # Supply the bucket via TF_CLI_ARGS_init="-backend-config=bucket=..." (see .env.example).
    key          = "homelab-cluster/proxmox/terraform.tfstate"
    region       = "us-west-1"
    encrypt      = true
    use_lockfile = true
  }
}
