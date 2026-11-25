package main

import (
	"bytes"
	"context"
	_ "embed"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

//go:embed reep-wallet-helper.mjs
var walletHelper []byte

func nodeEnvironment() []string {
	var environment []string
	for _, entry := range os.Environ() {
		key, _, _ := strings.Cut(entry, "=")
		switch strings.ToUpper(key) {
		case "NODE_OPTIONS", "NODE_PATH", "REEP_NPM_MODULES":
			continue
		}
		environment = append(environment, entry)
	}
	return environment
}

func npmEntry(node string) (string, error) {
	dirs := []string{filepath.Dir(node)}
	if npm, err := exec.LookPath("npm.cmd"); err == nil {
		dirs = append(dirs, filepath.Dir(npm))
	}
	for _, dir := range dirs {
		entry := filepath.Join(dir, "node_modules", "npm", "bin", "npm-cli.js")
		if info, err := os.Stat(entry); err == nil && info.Mode().IsRegular() {
			return entry, nil
		}
	}
	return "", errors.New("npm is unavailable. Install Node.js with npm and Add to PATH enabled.")
}

func globalModules(node string, environment []string) (string, error) {
	entry, err := npmEntry(node)
	if err != nil {
		return "", err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	command := exec.CommandContext(ctx, node, entry, "root", "-g")
	command.Env = environment
	output, err := command.Output()
	if err != nil {
		return "", errors.New("Could not locate the global npm packages. Run npm.cmd root -g to check your Node.js setup.")
	}
	root := strings.TrimSpace(string(output))
	if !filepath.IsAbs(root) {
		return "", errors.New("npm returned an invalid global package directory.")
	}
	manifest := filepath.Join(root, "@binance", "agentic-wallet", "package.json")
	if info, err := os.Stat(manifest); err != nil || !info.Mode().IsRegular() {
		return "", errors.New("Install and pair the official Binance Agentic Wallet CLI before opening REEP Wallet Helper.")
	}
	return root, nil
}

func run() error {
	node, err := exec.LookPath("node.exe")
	if err != nil {
		return errors.New("Install Node.js 22 or later and enable Add to PATH.")
	}
	environment := nodeEnvironment()
	modules, err := globalModules(node, environment)
	if err != nil {
		return err
	}
	command := exec.Command(node, "--input-type=module", "-", "--open")
	command.Env = append(environment, "REEP_NPM_MODULES="+modules)
	command.Stdin = bytes.NewReader(walletHelper)
	command.Stdout, command.Stderr = os.Stdout, os.Stderr
	fmt.Println("Keep this window open while using REEP Wallet Helper.")
	return command.Run()
}

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		fmt.Fprintln(os.Stderr, "Press Enter to close this window.")
		_, _ = io.ReadFull(os.Stdin, make([]byte, 1))
		os.Exit(1)
	}
}
