package datasources

import "strings"

func contains(values []string, want string) bool {
	for _, value := range values {
		if value == want {
			return true
		}
	}
	return false
}

func join(values []string) string {
	return strings.Join(values, ", ")
}
