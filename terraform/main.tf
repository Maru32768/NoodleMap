terraform {
  required_version = ">= 1.15.5"

  required_providers {
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "~> 5.19"
    }
    google = {
      source  = "hashicorp/google"
      version = "~> 6.0"
    }
  }
}

provider "cloudflare" {}

provider "google" {
  project = var.gcp_project_id
  region  = var.gcp_region
  zone    = var.gcp_zone
}

module "basemap_r2" {
  source = "./modules/cloudflare-r2-basemap"

  cloudflare_account_id = "27f0188849b71a6222f1aa078299a54a"
  cloudflare_zone_id    = "724b74db75b1a43f6253f8a50d384a26"
}

module "og_images_r2" {
  source = "./modules/cloudflare-r2-og-images"

  cloudflare_account_id = "27f0188849b71a6222f1aa078299a54a"
  cloudflare_zone_id    = "724b74db75b1a43f6253f8a50d384a26"
}

module "og_worker" {
  source = "./modules/cloudflare-worker-og"

  cloudflare_account_id = "27f0188849b71a6222f1aa078299a54a"
  cloudflare_zone_id    = "724b74db75b1a43f6253f8a50d384a26"
  backend_origin        = var.backend_origin
  script                = file("${path.root}/../edge/og-worker.js")
}

module "monitor_worker" {
  source = "./modules/cloudflare-worker-monitor"

  cloudflare_account_id = "27f0188849b71a6222f1aa078299a54a"
  cloudflare_zone_id    = "724b74db75b1a43f6253f8a50d384a26"
  script                = file("${path.root}/../edge/monitor-worker.js")
  vm_ip                 = var.enable_gcp ? module.gcp_host[0].external_ip : ""
  discord_webhook_url   = var.discord_webhook_url
}

module "meal_record_images_r2" {
  source = "./modules/cloudflare-r2-meal-record-images"

  cloudflare_account_id = "27f0188849b71a6222f1aa078299a54a"
  cloudflare_zone_id    = "724b74db75b1a43f6253f8a50d384a26"
}

removed {
  from = module.visit_images_r2.cloudflare_r2_bucket.visit_images
  lifecycle {
    destroy = false
  }
}

import {
  to = module.meal_record_images_r2.cloudflare_r2_bucket.meal_record_images
  id = "27f0188849b71a6222f1aa078299a54a/noodle-map-meal-record-images/default"
}

moved {
  from = module.visit_images_r2.cloudflare_r2_custom_domain.visit_images
  to   = module.meal_record_images_r2.cloudflare_r2_custom_domain.meal_record_images
}

module "backups_r2" {
  source = "./modules/cloudflare-r2-backups"

  cloudflare_account_id = "27f0188849b71a6222f1aa078299a54a"
}

module "meal_record_draft_images_r2" {
  source = "./modules/cloudflare-r2-meal-record-draft-images"

  cloudflare_account_id = "27f0188849b71a6222f1aa078299a54a"
}

module "gcp_host" {
  count  = var.enable_gcp ? 1 : 0
  source = "./modules/gcp-host"

  project_id = var.gcp_project_id
  region     = var.gcp_region
  zone       = var.gcp_zone
}
