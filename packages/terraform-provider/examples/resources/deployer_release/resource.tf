resource "deployer_release" "api" {
  service_id = deployer_service.api.id
  branch     = "main"
}
