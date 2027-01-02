locals {
  appliance_vms = {
    # Camera recorder (NVR). The guest is configured by ansible/frigate.yml.
    frigate = {
      node_name  = "poseidon"
      vm_id      = 104
      name       = "frigate"
      tags       = ["frigate"]
      on_boot    = true
      started    = true
      bios       = "ovmf"
      machine    = "q35"
      boot_order = ["scsi0"]
      # The cloud image has no guest agent until Ansible installs it.
      agent = { enabled = true, wait_for_ip = { disabled = true } }
      cpu   = { cores = 4, sockets = 1, type = "host" }
      # No ballooning: PCI passthrough pins all guest memory.
      memory   = { dedicated = 4096 }
      efi_disk = { pre_enrolled_keys = false }
      disks = [
        # Downloaded to poseidon by hand and checked against Debian's SHA512SUMS;
        # the API token can't download images (needs Sys.Modify).
        { interface = "scsi0", size = 20, discard = "on", iothread = true, ssd = true, import_from = "local:import/debian-13-generic-amd64-20261217-2695.qcow2" },
        # Recordings, left out of the nightly backups. The storage is a folder on
        # poseidon's USB drive, which also holds the media library: see
        # ansible/README.md.
        { interface = "scsi1", datastore_id = "usb-recordings", size = 600, backup = false, discard = "on", iothread = true, ssd = true },
      ]
      network_devices = [
        { bridge = "vmbr0", firewall = true, mac_address = "BC:24:11:F4:16:A7", model = "virtio" },
      ]
      initialization = {
        ipv4         = { address = "dhcp" }
        user_account = { username = "nverk", keys = var.default_ssh_public_key != null ? [var.default_ssh_public_key] : [] }
      }
      operating_system = { type = "l26" }

      # Whole-iGPU passthrough for video decoding and OpenVINO detection.
      hostpci = [
        { device = "hostpci0", mapping = proxmox_hardware_mapping_pci.igpu_poseidon.name, pcie = true },
      ]
    }
  }
}
