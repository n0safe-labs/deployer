resource "deployer_api_key" "ci" {
  name            = "ci-deploys"
  role            = "deployer"
  expires_in_days = 90
}
