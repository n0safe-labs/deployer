BINARY := terraform-provider-deployer
VERSION ?= dev

.PHONY: build test vet fmt tidy install clean

build:
	go build -trimpath -ldflags "-X main.version=$(VERSION)" -o $(BINARY) .

test:
	go test ./...

vet:
	go vet ./...

fmt:
	gofmt -w .

tidy:
	go mod tidy

install: build
	@echo "Built ./$(BINARY). Point dev_overrides at $(CURDIR)."

clean:
	rm -f $(BINARY)
