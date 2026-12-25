// Command musth-web serves the musth page (web/) as plain files: the page
// then finds no local server and reaches a console over WebUSB, as it would
// from any static host.
//
//	musth-web [serve]       run the server (the default command)
//	musth-web healthcheck   exit 0 if the local health listener answers /healthz (for Docker HEALTHCHECK)
//
// LISTEN (default :8080) is the page's address; HEALTH_LISTEN (default :8081)
// a second address that serves only /healthz, for probes; WEB_DIR (default
// web) the directory served. Standard library only.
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
	"sync"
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
	writeTimeout = 30 * time.Second
	// Short, so idle keep-alive connections give their place under maxConns
	// back soon; a client (or a proxy) opens a new one when it needs it.
	idleTimeout    = 15 * time.Second
	maxHeaderBytes = 8 << 10
	// Connections open at once on the page's listener; more wait in the
	// kernel's backlog. The page is a few dozen small files, so a browser
	// needs at most a handful. The health listener is outside this cap, so
	// probes are answered while it is full.
	maxConns = 256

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
	healthListen := envOr("HEALTH_LISTEN", ":8081")
	cmd := "serve"
	if len(args) > 0 {
		cmd = args[0]
	}
	if len(args) > 1 {
		return fmt.Errorf("%w: %q", errUsage, args[1])
	}
	switch cmd {
	case "healthcheck":
		return healthcheck(ctx, healthListen)
	case "serve":
	default:
		return fmt.Errorf("%w: %q", errUsage, cmd)
	}

	// SIGTERM is how Kubernetes and Docker stop the container.
	ctx, stop := signal.NotifyContext(ctx, os.Interrupt, syscall.SIGTERM)
	defer stop()

	log := slog.New(slog.NewTextHandler(stderr, nil))
	site, err := newSite(envOr("WEB_DIR", "web"), log)
	if err != nil {
		return err
	}
	defer site.Close()

	ln, err := net.Listen("tcp", listen)
	if err != nil {
		return err
	}
	hln, err := net.Listen("tcp", healthListen)
	if err != nil {
		ln.Close()
		return err
	}
	return serve(ctx, log, shutdownGrace,
		endpoint{"page", limitListener(ln, maxConns), site},
		endpoint{"health", hln, site.healthOnly()})
}

// endpoint is a listener and what it serves.
type endpoint struct {
	name string
	ln   net.Listener
	h    http.Handler
}

// newServer is the HTTP server with its timeouts and limits.
// DisableGeneralOptionsHandler hands "OPTIONS *" to the handler, which
// answers 405 with the usual headers.
func newServer(h http.Handler, log *slog.Logger) *http.Server {
	return &http.Server{
		Handler:                      h,
		ReadHeaderTimeout:            readHeaderTimeout,
		ReadTimeout:                  readTimeout,
		WriteTimeout:                 writeTimeout,
		IdleTimeout:                  idleTimeout,
		MaxHeaderBytes:               maxHeaderBytes,
		DisableGeneralOptionsHandler: true,
		ErrorLog:                     slog.NewLogLogger(log.Handler(), slog.LevelWarn),
	}
}

// serve answers on every endpoint until ctx is cancelled or one of them
// fails, then shuts them all down, giving the requests in flight grace to
// finish.
func serve(ctx context.Context, log *slog.Logger, grace time.Duration, eps ...endpoint) error {
	srvs := make([]*http.Server, len(eps))
	done := make(chan error, len(eps))
	for i, ep := range eps {
		srvs[i] = newServer(ep.h, log)
		go func() { done <- srvs[i].Serve(ep.ln) }()
		log.Info("serving", "endpoint", ep.name, "addr", ep.ln.Addr().String())
	}

	var failed error
	select {
	case failed = <-done:
	case <-ctx.Done():
	}
	log.Info("shutting down")
	sctx, cancel := context.WithTimeout(context.Background(), grace)
	defer cancel()
	errs := []error{failed}
	for _, srv := range srvs {
		errs = append(errs, srv.Shutdown(sctx))
	}
	waiting := len(eps)
	if failed != nil {
		waiting--
	}
	for range waiting {
		if err := <-done; !errors.Is(err, http.ErrServerClosed) {
			errs = append(errs, err)
		}
	}
	return errors.Join(errs...)
}

// limitListener accepts at most n connections at once: Accept waits until
// one of them closes, or the listener is closed.
func limitListener(ln net.Listener, n int) net.Listener {
	return &limited{Listener: ln, sem: make(chan struct{}, n), done: make(chan struct{})}
}

type limited struct {
	net.Listener
	sem       chan struct{}
	done      chan struct{}
	closeOnce sync.Once
}

func (l *limited) Close() error {
	l.closeOnce.Do(func() { close(l.done) })
	return l.Listener.Close()
}

func (l *limited) Accept() (net.Conn, error) {
	select {
	case l.sem <- struct{}{}:
	case <-l.done:
		return nil, net.ErrClosed
	}
	c, err := l.Listener.Accept()
	if err != nil {
		<-l.sem
		return nil, err
	}
	return &limitedConn{Conn: c, release: sync.OnceFunc(func() { <-l.sem })}, nil
}

type limitedConn struct {
	net.Conn
	release func()
}

func (c *limitedConn) Close() error {
	err := c.Conn.Close()
	c.release()
	return err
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
