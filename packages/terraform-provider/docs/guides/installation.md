---
page_title: "Installation"
description: |-
  Build, override and install the Deployer Terraform provider.
---

# Installation

The provider address is `deployer/deployer` (fully qualified:
`registry.terraform.io/deployer/deployer`). It speaks Terraform plugin protocol
v6 and requires Terraform 1.5 or newer.

## Local development override

Build the binary into this package directory:

```bash
cd packages/terraform-provider
go build -o terraform-provider-deployer .
```

Create or edit `~/.terraformrc`:

```hcl
provider_installation {
  dev_overrides {
    "deployer/deployer" = "/absolute/path/to/deployer/packages/terraform-provider"
  }
  direct {}
}
```

`dev_overrides` points at the **directory**, not the binary. Terraform will
print a warning that the provider is overridden; `terraform init` is not needed
for an overridden provider. Run `terraform plan` / `terraform apply` from the
Terraform configuration that uses `source = "deployer/deployer"`.

To stop using the override, remove the block (or unset the CLI config file with
`TF_CLI_CONFIG_FILE`).

## Build a release artifact

The release artifact is a single executable per platform, named
`terraform-provider-deployer_v<version>` (Terraform also accepts the shorter
`terraform-provider-deployer`). A minimal build matrix:

```bash
for target in \
  darwin/amd64 darwin/arm64 \
  linux/amd64 linux/arm64 \
  windows/amd64 windows/arm64; do
  GOOS=${target%/*} GOARCH=${target#*/} \
    go build -trimpath -ldflags "-s -w -X main.version=0.1.0" \
    -o "dist/terraform-provider-deployer_v0.1.0_${target%/*}_${target#*/}" .
done
```

Package each binary in a zip whose filename matches the platform, publish a
`SHA256SUMS` file, and (for the public Terraform Registry) sign the checksums
with the GPG key registered for the `deployer` namespace. Registry publishing is
an operational step outside this repository; a private registry, an internal
filesystem mirror, or a `network_mirror` works the same way with the same
address.

For a **filesystem mirror**, place each zip under:

```text
/opt/terraform-provider-mirror/registry.terraform.io/deployer/deployer/0.1.0/<platform>/
```

and configure:

```hcl
provider_installation {
  filesystem_mirror {
    path    = "/opt/terraform-provider-mirror"
    include = ["registry.terraform.io/deployer/deployer"]
  }
  direct {}
}
```

## Verify

```bash
terraform providers schema -json | jq '.provider_schemas["registry.terraform.io/deployer/deployer"]'
```

The output should list the resources and data sources documented in this
directory.
