// Command terraform-provider-deployer is the Terraform provider for the public
// Deployer BFF API.
package main

import (
	"context"
	"flag"
	"log"

	"github.com/hashicorp/terraform-plugin-framework/providerserver"

	"github.com/deployer/terraform-provider/internal/provider"
)

// version is replaced at build time with -ldflags "-X main.version=<version>".
var version = "dev"

func main() {
	var debug bool
	flag.BoolVar(&debug, "debug", false, "run the provider with support for debuggers like delve")
	flag.Parse()

	err := providerserver.Serve(context.Background(), provider.New(version), providerserver.ServeOpts{
		Address: "registry.terraform.io/deployer/deployer",
		Debug:   debug,
	})
	if err != nil {
		log.Fatal(err)
	}
}
