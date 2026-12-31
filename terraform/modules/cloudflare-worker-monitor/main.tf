# What the Worker last saw, so that it reports changes instead of repeating itself. R2 rather than
# Workers KV: its reads are never stale, and the CI token can already manage it.
resource "cloudflare_r2_bucket" "state" {
  account_id    = var.cloudflare_account_id
  name          = "noodle-map-monitor"
  location      = "apac"
  storage_class = "Standard"
}

resource "cloudflare_workers_script" "monitor" {
  account_id         = var.cloudflare_account_id
  script_name        = "noodle-map-monitor"
  content            = var.script
  main_module        = "monitor-worker.js"
  compatibility_date = "2026-10-01"

  bindings = [
    {
      name = "DISCORD_WEBHOOK_URL"
      type = "secret_text"
      text = var.discord_webhook_url
    },
    {
      name = "SITE_ORIGIN"
      type = "plain_text"
      text = "https://${var.hostname}"
    },
    {
      name        = "STATE"
      type        = "r2_bucket"
      bucket_name = cloudflare_r2_bucket.state.name
    },
    {
      name = "VM_IP"
      type = "plain_text"
      text = var.vm_ip
    },
  ]

  # Keeps the Worker's console.error lines, such as a message that Discord refused.
  observability = {
    enabled = true
  }
}

resource "cloudflare_workers_route" "monitor" {
  zone_id = var.cloudflare_zone_id
  pattern = "${var.hostname}/_monitor/*"
  script  = cloudflare_workers_script.monitor.script_name
}

resource "cloudflare_workers_cron_trigger" "monitor" {
  account_id  = var.cloudflare_account_id
  script_name = cloudflare_workers_script.monitor.script_name
  schedules   = [{ cron = "*/5 * * * *" }]
}
