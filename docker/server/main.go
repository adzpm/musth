// Command musth-web serves the musth page (web/) as plain files: the page
// then finds no local server and reaches a console over WebUSB, as it would
// from any static host.
//
//	musth-web [serve]       run the server (the default command)
//	musth-web healthcheck   exit 0 if the local server answers /healthz (for Docker HEALTHCHECK)
//
// LISTEN (default :8080) is the address; WEB_DIR (default web) the directory
// served. Standard library only.
package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"
)

const (
	// Requests in flight get this long to finish after SIGTERM; Kubernetes
	// waits 30 s before it kills the container.
	shutdownGrace = 10 * time.Second

	readHeaderTimeout = 10 * time.Second
	readTimeout       = 20 * time.Second
	// The largest file is a few hundred kilobytes.
	writeTimeout   = 30 * time.Second
	idleTimeout    = 60 * time.Second
	maxHeaderBytes = 16 << 10

	healthcheckTimeout = 3 * time.Second
)

func main() {
	if err := run(context.Background(), os.Args[1:], os.Stderr); err != nil {
		fmt.Fprintln(os.Stderr, "musth-web:", err)
		os.Exit(1)
	}
}

var errUsage = errors.New("unexpected argument (commands: serve, healthcheck)")

func run(ctx context.Context, args []string, stderr io.Writer) error {
	listen := envOr("LISTEN", ":8080")
	cmd := "serve"
	if len(args) > 0 {
		cmd = args[0]
	}
	if len(args) > 1 {
		return fmt.Errorf("%w: %q", errUsage, args[1])
	}
	switch cmd {
	case "healthcheck":
		return healthcheck(ctx, listen)
	case "serve":
	default:
		return fmt.Errorf("%w: %q", errUsage, cmd)
	}

	// SIGTERM is how Kubernetes and Docker stop the container.
	ctx, stop := signal.NotifyContext(ctx, os.Interrupt, syscall.SIGTERM)
	defer stop()

	site, err := newSite(envOr("WEB_DIR", "web"))
	if err != nil {
		return err
	}
	defer site.Close()

	ln, err := net.Listen("tcp", listen)
	if err != nil {
		return err
	}
	return serve(ctx, ln, site, slog.New(slog.NewTextHandler(stderr, nil)), shutdownGrace)
}

// serve answers on ln until ctx is cancelled, then gives the requests in
// flight grace to finish.
func serve(ctx context.Context, ln net.Listener, h http.Handler, log *slog.Logger, grace time.Duration) error {
	srv := &http.Server{
		Handler:           h,
		ReadHeaderTimeout: readHeaderTimeout,
		ReadTimeout:       readTimeout,
		WriteTimeout:      writeTimeout,
		IdleTimeout:       idleTimeout,
		MaxHeaderBytes:    maxHeaderBytes,
		ErrorLog:          slog.NewLogLogger(log.Handler(), slog.LevelWarn),
	}
	done := make(chan error, 1)
	go func() { done <- srv.Serve(ln) }()
	log.Info("serving", "addr", ln.Addr().String())

	select {
	case err := <-done:
		return err
	case <-ctx.Done():
	}
	log.Info("shutting down")
	sctx, cancel := context.WithTimeout(context.Background(), grace)
	defer cancel()
	if err := srv.Shutdown(sctx); err != nil {
		return err
	}
	if err := <-done; !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}

// healthcheck asks the local server's /healthz (distroless has no curl).
func healthcheck(ctx context.Context, listen string) error {
	host, port, err := net.SplitHostPort(listen)
	if err != nil {
		return err
	}
	if host == "" || host == "0.0.0.0" || host == "::" {
		host = "127.0.0.1"
	}
	ctx, cancel := context.WithTimeout(ctx, healthcheckTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "http://"+net.JoinHostPort(host, port)+healthPath, nil)
	if err != nil {
		return err
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(res.Body, 64))
	if res.StatusCode != http.StatusOK || strings.TrimSpace(string(body)) != "ok" {
		return fmt.Errorf("unhealthy: %s", res.Status)
	}
	return nil
}

func envOr(name, fallback string) string {
	if v, ok := os.LookupEnv(name); ok && v != "" {
		return v
	}
	return fallback
}
