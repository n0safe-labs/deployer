resource "deployer_project_domain" "root" {
  project_id          = deployer_project.shop.id
  domain              = "shop.example.com"
  verification_method = "txt_record"
  is_primary          = true
  verify_on_create    = true
}
