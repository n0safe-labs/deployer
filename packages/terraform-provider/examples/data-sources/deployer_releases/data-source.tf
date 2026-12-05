data "deployer_releases" "failed" {
  service_id = deployer_service.api.id
  status     = "failed"
}
