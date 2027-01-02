resource "proxmox_virtual_environment_vm" "vms" {
  for_each = local.vms

  name      = each.value.name
  node_name = each.value.node_name
  vm_id     = each.value.vm_id
  tags      = try(each.value.tags, [])
  template  = try(each.value.template, false)
  on_boot   = try(each.value.on_boot, false)
  started   = try(each.value.started, null)

  bios          = try(each.value.bios, "seabios")
  machine       = try(each.value.machine, null)
  scsi_hardware = try(each.value.scsi_hardware, "virtio-scsi-single")
  boot_order    = try(each.value.boot_order, null)

  dynamic "agent" {
    for_each = try(each.value.agent, null) == null ? [] : [each.value.agent]

    content {
      enabled = try(agent.value.enabled, true)

      dynamic "wait_for_ip" {
        for_each = try(agent.value.wait_for_ip, null) == null ? [] : [agent.value.wait_for_ip]

        content {
          disabled = try(wait_for_ip.value.disabled, null)
        }
      }
    }
  }

  cpu {
    cores   = each.value.cpu.cores
    sockets = try(each.value.cpu.sockets, 1)
    type    = try(each.value.cpu.type, "x86-64-v2-AES")
  }

  memory {
    dedicated = each.value.memory.dedicated
  }

  dynamic "efi_disk" {
    for_each = try(each.value.efi_disk, null) == null ? [] : [each.value.efi_disk]

    content {
      datastore_id      = try(efi_disk.value.datastore_id, "local-lvm")
      pre_enrolled_keys = try(efi_disk.value.pre_enrolled_keys, null)
      type              = try(efi_disk.value.type, "4m")
    }
  }

  dynamic "disk" {
    for_each = each.value.disks

    content {
      backup       = try(disk.value.backup, null)
      datastore_id = try(disk.value.datastore_id, "local-lvm")
      discard      = try(disk.value.discard, null)
      import_from  = try(disk.value.import_from, null)
      interface    = disk.value.interface
      iothread     = try(disk.value.iothread, null)
      size         = try(disk.value.size, null)
      ssd          = try(disk.value.ssd, null)
    }
  }

  # network_device is a list-of-objects attribute (not a block), so bpg/proxmox
  # requires every attribute key to be present on each object literal.
  network_device = [
    for device in try(each.value.network_devices, []) : {
      bridge       = device.bridge
      disconnected = null
      enabled      = null
      firewall     = try(device.firewall, null)
      mac_address  = try(device.mac_address, null)
      model        = try(device.model, "virtio")
      mtu          = null
      queues       = null
      rate_limit   = null
      trunks       = null
      vlan_id      = null
    }
  ]

  dynamic "initialization" {
    for_each = try(each.value.initialization, null) == null ? [] : [each.value.initialization]

    content {
      datastore_id = try(initialization.value.datastore_id, "local-lvm")
      interface    = try(initialization.value.interface, "ide2")

      dynamic "dns" {
        for_each = try(initialization.value.dns, null) == null ? [] : [initialization.value.dns]

        content {
          domain  = try(dns.value.domain, null)
          servers = try(dns.value.servers, null)
        }
      }

      dynamic "ip_config" {
        for_each = try(initialization.value.ipv4, null) == null ? [] : [initialization.value]

        content {
          dynamic "ipv4" {
            for_each = [ip_config.value.ipv4]

            content {
              address = ipv4.value.address
              gateway = try(ipv4.value.gateway, null)
            }
          }
        }
      }

      dynamic "user_account" {
        for_each = try(initialization.value.user_account, null) == null ? [] : [initialization.value.user_account]

        content {
          username = user_account.value.username
          keys     = try(user_account.value.keys, [])
        }
      }
    }
  }

  dynamic "operating_system" {
    for_each = try(each.value.operating_system, null) == null ? [] : [each.value.operating_system]

    content {
      type = try(operating_system.value.type, null)
    }
  }

  dynamic "hostpci" {
    for_each = try(each.value.hostpci, [])

    content {
      device  = hostpci.value.device
      mapping = try(hostpci.value.mapping, null)
      mdev    = try(hostpci.value.mdev, null)
      pcie    = try(hostpci.value.pcie, null)
    }
  }

  lifecycle {
    ignore_changes = [
      reboot,
      started,
      initialization[0].user_account[0].password,
    ]
  }
}
