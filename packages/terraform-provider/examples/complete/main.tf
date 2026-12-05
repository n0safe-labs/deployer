terraform {
  required_providers {
    deployer = {
      source = "deployer/deployer"
    }
  }
}

variable "deployer_token" {
  type      = string
  sensitive = true
}

variable "database_url" {
  type      = string
  sensitive = true
}

provider "deployer" {
  endpoint = "https://deployer.example.com"
  token    = var.deployer_token
}

resource "deployer_project" "shop" {
  name        = "shop"
  description = "Shop platform"
  base_domain = "apps.example.com"

  # The public API has no project delete. Removing the resource from
  # configuration without this policy fails instead of orphaning silently.
  deletion_policy = "error"
}

resource "deployer_service" "api" {
  project_id        = deployer_project.shop.id
  name              = "api"
  source            = "git"
  repository_url    = "https://github.com/acme/api.git"
  branch            = "main"
  dockerfile_path   = "Dockerfile"
  port              = 8080
  health_check_path = "/health"
  kind              = "application"
  replicas          = 2
}

data "deployer_environments" "api" {
  service_id = deployer_service.api.id
}

resource "deployer_service_variable" "database_url" {
  service_id     = deployer_service.api.id
  environment_id = one([
    for env in data.deployer_environments.api.environments : env.id
    if env.name == "production"
  ])
  key       = "DATABASE_URL"
  value     = var.database_url
  is_secret = true
}

resource "deployer_project_domain" "root" {
  project_id          = deployer_project.shop.id
  domain              = "shop.example.com"
  verification_method = "txt_record"
  is_primary          = true
}

resource "deployer_service_domain" "api" {
  service_id        = deployer_service.api.id
  project_domain_id = deployer_project_domain.root.id
  subdomain         = "api"
  is_primary        = true
}

resource "deployer_release" "api" {
  service_id     = deployer_service.api.id
  environment_id = one([
    for env in data.deployer_environments.api.environments : env.id
    if env.name == "production"
  ])
  branch = "main"
}

data "deployer_releases" "api" {
  service_id = deployer_service.api.id
  depends_on = [deployer_release.api]
}

resource "deployer_api_key" "ci" {
  name            = "ci"
  role            = "deployer"
  expires_in_days = 90
}
