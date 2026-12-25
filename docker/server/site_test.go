package main

import (
	"context"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// A small web/ tree with one file of every kind the page has.
func testSite(t *testing.T) (*site, string) {
	t.Helper()
	dir := t.TempDir()
	files := map[string]string{
		"index.html":          "<!doctype html><title>musth</title>",
		"app.js":              "export {};",
		"lib.mjs":             "export {};",
		"style.css":           "body{}",
		"variants/index.json": "[]",
		"fonts/a/a.ttf":       "\x00\x01\x00\x00",
		"fonts/a/OFL.txt":     "licence",
		"icon.svg":            "<svg/>",
		"pic.png":             "\x89PNG",
		"blob.bin":            "data",
		"sub/index.html":      "<p>sub</p>",
		"empty/.keep":         "",
		".hidden":             "secret",
	}
	for name, body := range files {
		p := filepath.Join(dir, name)
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	s, err := newSite(dir)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	return s, dir
}

func do(t *testing.T, h http.Handler, method, target string, hdr ...string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(method, target, nil)
	for i := 0; i+1 < len(hdr); i += 2 {
		req.Header.Set(hdr[i], hdr[i+1])
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func checkSecurityHeaders(t *testing.T, rec *httptest.ResponseRecorder, what string) {
	t.Helper()
	for _, kv := range securityHeaders {
		if got := rec.Header().Get(kv[0]); got != kv[1] {
			t.Errorf("%s: %s = %q, want %q", what, kv[0], got, kv[1])
		}
	}
}

func TestTypesAndHeaders(t *testing.T) {
	s, _ := testSite(t)
	cases := []struct{ path, ctype, body string }{
		{"/", "text/html; charset=utf-8", "<!doctype html><title>musth</title>"},
		{"/index.html", "text/html; charset=utf-8", "<!doctype html><title>musth</title>"},
		{"/app.js", "text/javascript; charset=utf-8", "export {};"},
		{"/lib.mjs", "text/javascript; charset=utf-8", "export {};"},
		{"/style.css", "text/css; charset=utf-8", "body{}"},
		{"/variants/index.json", "application/json", "[]"},
		{"/fonts/a/a.ttf", "font/ttf", "\x00\x01\x00\x00"},
		{"/fonts/a/OFL.txt", "text/plain; charset=utf-8", "licence"},
		{"/icon.svg", "image/svg+xml", "<svg/>"},
		{"/pic.png", "image/png", "\x89PNG"},
		{"/blob.bin", "application/octet-stream", "data"},
		{"/sub/", "text/html; charset=utf-8", "<p>sub</p>"},
		{"/app.js?v=2", "text/javascript; charset=utf-8", "export {};"},
	}
	for _, c := range cases {
		rec := do(t, s, http.MethodGet, c.path)
		if rec.Code != http.StatusOK {
			t.Errorf("%s: status %d", c.path, rec.Code)
			continue
		}
		if got := rec.Header().Get("Content-Type"); got != c.ctype {
			t.Errorf("%s: Content-Type %q, want %q", c.path, got, c.ctype)
		}
		if rec.Body.String() != c.body {
			t.Errorf("%s: body %q", c.path, rec.Body.String())
		}
		if rec.Header().Get("ETag") == "" && rec.Header().Get("Last-Modified") == "" {
			t.Errorf("%s: no validator for revalidation", c.path)
		}
		checkSecurityHeaders(t, rec, c.path)
	}
}

func TestHeadHasNoBody(t *testing.T) {
	s, _ := testSite(t)
	rec := do(t, s, http.MethodHead, "/app.js")
	if rec.Code != http.StatusOK || rec.Body.Len() != 0 {
		t.Fatalf("HEAD: %d with %d bytes", rec.Code, rec.Body.Len())
	}
	if rec.Header().Get("Content-Length") != "10" {
		t.Errorf("HEAD: Content-Length %q", rec.Header().Get("Content-Length"))
	}
	checkSecurityHeaders(t, rec, "HEAD")
}

func TestOnlyGetAndHead(t *testing.T) {
	s, _ := testSite(t)
	for _, m := range []string{http.MethodPost, http.MethodPut, http.MethodDelete, http.MethodPatch, http.MethodOptions, "PROPFIND"} {
		rec := do(t, s, m, "/index.html")
		if rec.Code != http.StatusMethodNotAllowed {
			t.Errorf("%s: status %d", m, rec.Code)
		}
		if rec.Header().Get("Allow") != "GET, HEAD" {
			t.Errorf("%s: Allow %q", m, rec.Header().Get("Allow"))
		}
		checkSecurityHeaders(t, rec, m)
	}
}

func TestNotFoundIsPlain(t *testing.T) {
	s, dir := testSite(t)
	outside := filepath.Join(t.TempDir(), "outside.txt")
	if err := os.WriteFile(outside, []byte("outside"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(dir, "link.txt")); err != nil {
		t.Fatal(err)
	}
	for _, p := range []string{
		"/nope", "/nope.js", "/.hidden", "/empty/.keep", "/empty/", "/../../etc/passwd",
		"/%2e%2e/%2e%2e/etc/passwd", "/fonts/a/", "/link.txt", "/classic/",
	} {
		rec := do(t, s, http.MethodGet, p)
		if rec.Code != http.StatusNotFound {
			t.Errorf("%s: status %d, body %q", p, rec.Code, rec.Body.String())
			continue
		}
		if rec.Header().Get("Content-Type") != "text/plain; charset=utf-8" || rec.Body.String() != "Not Found\n" {
			t.Errorf("%s: not a plain 404: %q %q", p, rec.Header().Get("Content-Type"), rec.Body.String())
		}
		if strings.Contains(rec.Body.String(), "outside") || strings.Contains(rec.Body.String(), "secret") {
			t.Errorf("%s: leaked a file", p)
		}
		checkSecurityHeaders(t, rec, p)
	}
}

func TestDirectoryWithoutSlashRedirects(t *testing.T) {
	s, _ := testSite(t)
	rec := do(t, s, http.MethodGet, "/sub?x=1")
	if rec.Code != http.StatusMovedPermanently || rec.Header().Get("Location") != "/sub/?x=1" {
		t.Fatalf("got %d to %q", rec.Code, rec.Header().Get("Location"))
	}
	checkSecurityHeaders(t, rec, "redirect")
}

func TestConditionalAndRange(t *testing.T) {
	s, _ := testSite(t)
	first := do(t, s, http.MethodGet, "/app.js")
	etag, lm := first.Header().Get("ETag"), first.Header().Get("Last-Modified")
	if lm == "" {
		t.Fatal("no Last-Modified")
	}
	if rec := do(t, s, http.MethodGet, "/app.js", "If-Modified-Since", lm); rec.Code != http.StatusNotModified {
		t.Errorf("If-Modified-Since: %d", rec.Code)
	}
	if etag != "" {
		if rec := do(t, s, http.MethodGet, "/app.js", "If-None-Match", etag); rec.Code != http.StatusNotModified {
			t.Errorf("If-None-Match: %d", rec.Code)
		}
	}
	rec := do(t, s, http.MethodGet, "/app.js", "Range", "bytes=0-5")
	if rec.Code != http.StatusPartialContent || rec.Body.String() != "export" {
		t.Errorf("Range: %d %q", rec.Code, rec.Body.String())
	}
}

func TestHealthz(t *testing.T) {
	s, _ := testSite(t)
	rec := do(t, s, http.MethodGet, "/healthz")
	if rec.Code != http.StatusOK || rec.Body.String() != "ok\n" {
		t.Fatalf("healthz: %d %q", rec.Code, rec.Body.String())
	}
	checkSecurityHeaders(t, rec, "healthz")
	if rec := do(t, s, http.MethodHead, "/healthz"); rec.Code != http.StatusOK || rec.Body.Len() != 0 {
		t.Errorf("HEAD healthz: %d", rec.Code)
	}
}

func TestServeHealthcheckAndShutdown(t *testing.T) {
	s, _ := testSite(t)
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- serve(ctx, ln, s, slog.New(slog.NewTextHandler(io.Discard, nil)), time.Second) }()

	addr := ln.Addr().String()
	if err := healthcheck(context.Background(), addr); err != nil {
		t.Fatalf("healthcheck: %v", err)
	}
	_, port, _ := net.SplitHostPort(addr)
	if err := healthcheck(context.Background(), ":"+port); err != nil {
		t.Fatalf("healthcheck on :port: %v", err)
	}
	cancel()
	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("serve: %v", err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("serve did not stop")
	}
	if err := healthcheck(context.Background(), addr); err == nil {
		t.Fatal("healthcheck passed after shutdown")
	}
}

func TestRunRefusesUnknownCommands(t *testing.T) {
	for _, args := range [][]string{{"nope"}, {"serve", "extra"}} {
		if err := run(context.Background(), args, io.Discard); err == nil {
			t.Errorf("%v: no error", args)
		}
	}
}

// The page is served as a static host would serve it: the token placeholder
// stays, so the page uses WebUSB.
func TestRealPageKeepsThePlaceholder(t *testing.T) {
	s, err := newSite(filepath.Join("..", "..", "web"))
	if err != nil {
		t.Skip("web/ not found")
	}
	defer s.Close()
	rec := do(t, s, http.MethodGet, "/")
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "__MUSTH_TOKEN__") {
		t.Fatalf("index.html: %d, placeholder present: %v", rec.Code, strings.Contains(rec.Body.String(), "__MUSTH_TOKEN__"))
	}
	for _, p := range []string{"/app.js", "/console-rules.json", "/variants/index.json", "/style.css"} {
		if rec := do(t, s, http.MethodGet, p); rec.Code != http.StatusOK {
			t.Errorf("%s: %d", p, rec.Code)
		}
	}
}
