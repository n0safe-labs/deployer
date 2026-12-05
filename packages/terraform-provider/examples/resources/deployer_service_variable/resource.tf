data "deployer_environments" "api" {
  service_id = deployer_service.api.id
}

resource "deployer_service_variable" "database_url" {
  service_id     = deployer_service.api.id
  environment_id = data.deployer_environments.api.environments[0].id
  key            = "DATABASE_URL"
  value          = var.database_url
  is_secret      = true
}
