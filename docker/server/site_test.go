package main

import (
	"bufio"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"io/fs"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

var quiet = slog.New(slog.NewTextHandler(io.Discard, nil))

// A small web/ tree with one file of every kind the page has.
func testSite(t *testing.T) (*site, string) {
	t.Helper()
	dir := writeTree(t)
	s, err := newSite(dir, quiet)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	return s, dir
}

func writeTree(t *testing.T) string {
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
		"same.js":             "export {};",
		"empty/.keep":         "",
		".hidden":             "secret",
		".git/config":         "secret",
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
	return dir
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
		if want := contentETag(c.body); rec.Header().Get("ETag") != want {
			t.Errorf("%s: ETag %q, want %q", c.path, rec.Header().Get("ETag"), want)
		}
		if rec.Header().Get("Last-Modified") == "" {
			t.Errorf("%s: no Last-Modified", c.path)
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
		"/nope", "/nope.js", "/.hidden", "/.git/config", "/.git/", "/empty/.keep", "/empty/",
		"/../../etc/passwd", "/%2e%2e/%2e%2e/etc/passwd", "/..%2f..%2fetc%2fpasswd",
		"/..%5c..%5cetc%5cpasswd", "/app.js%5c", "/app.js%00", "/%00", "/index.html%00.js",
		"/" + strings.Repeat("a", 4096), "/fonts/a/", "/link.txt",
		// A file is not a directory.
		"/app.js/", "/index.html/", "/fonts/a/a.ttf/",
		"//evil.example/", "/\\evil.example/",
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

// An encoded slash is a slash: the same file as its plain path.
func TestEncodedSlash(t *testing.T) {
	s, _ := testSite(t)
	if rec := do(t, s, http.MethodGet, "/fonts%2fa%2fa.ttf"); rec.Code != http.StatusOK || rec.Header().Get("Content-Type") != "font/ttf" {
		t.Errorf("got %d %q", rec.Code, rec.Header().Get("Content-Type"))
	}
}

func TestDirectoryWithoutSlashRedirects(t *testing.T) {
	s, _ := testSite(t)
	for target, want := range map[string]string{
		"/sub?x=1": "/sub/?x=1",
		"/fonts/a": "/fonts/a/",
		// The redirect stays on this host: the path is cleaned first, so it
		// never starts with two slashes.
		"//sub":        "/sub/",
		"///sub":       "/sub/",
		"//sub/../sub": "/sub/",
	} {
		rec := do(t, s, http.MethodGet, target)
		if rec.Code != http.StatusMovedPermanently || rec.Header().Get("Location") != want {
			t.Errorf("%s: got %d to %q, want %q", target, rec.Code, rec.Header().Get("Location"), want)
		}
		checkSecurityHeaders(t, rec, "redirect "+target)
	}
}

// Symbolic links inside the tree are not served, whether they point inside
// or outside it.
func TestSymlinksAreNotServed(t *testing.T) {
	dir := writeTree(t)
	for link, to := range map[string]string{
		"inside.js":  "app.js",
		"subdir":     "sub",
		"hidden.txt": ".hidden",
		"out":        t.TempDir(),
	} {
		if err := os.Symlink(to, filepath.Join(dir, link)); err != nil {
			t.Fatal(err)
		}
	}
	s, err := newSite(dir, quiet)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	for _, p := range []string{"/inside.js", "/subdir/", "/subdir/index.html", "/subdir", "/hidden.txt", "/out/"} {
		if rec := do(t, s, http.MethodGet, p); rec.Code != http.StatusNotFound {
			t.Errorf("%s: status %d", p, rec.Code)
		}
	}
	if rec := do(t, s, http.MethodGet, "/app.js"); rec.Code != http.StatusOK {
		t.Errorf("/app.js: %d", rec.Code)
	}
}

func contentETag(body string) string {
	sum := sha256.Sum256([]byte(body))
	return `"` + hex.EncodeToString(sum[:16]) + `"`
}

// The ETag is strong and comes from the content: equal files share it, and
// it does not depend on the modification time.
func TestETag(t *testing.T) {
	s, dir := testSite(t)
	a := do(t, s, http.MethodGet, "/app.js").Header().Get("ETag")
	if a != contentETag("export {};") || strings.HasPrefix(a, "W/") {
		t.Fatalf("ETag %q", a)
	}
	if b := do(t, s, http.MethodGet, "/same.js").Header().Get("ETag"); b != a {
		t.Errorf("equal content, ETags %q and %q", a, b)
	}
	if c := do(t, s, http.MethodGet, "/style.css").Header().Get("ETag"); c == a {
		t.Errorf("different content, same ETag %q", c)
	}
	old := time.Date(2001, 1, 1, 0, 0, 0, 0, time.UTC)
	if err := os.Chtimes(filepath.Join(dir, "app.js"), old, old); err != nil {
		t.Fatal(err)
	}
	s2, err := newSite(dir, quiet)
	if err != nil {
		t.Fatal(err)
	}
	defer s2.Close()
	rec := do(t, s2, http.MethodGet, "/app.js")
	if rec.Header().Get("ETag") != a {
		t.Errorf("ETag changed with the time: %q", rec.Header().Get("ETag"))
	}
	if rec.Header().Get("Last-Modified") != old.Format(http.TimeFormat) {
		t.Errorf("Last-Modified %q", rec.Header().Get("Last-Modified"))
	}

	for _, m := range []string{http.MethodGet, http.MethodHead} {
		rec := do(t, s, m, "/app.js", "If-None-Match", a)
		if rec.Code != http.StatusNotModified || rec.Body.Len() != 0 || rec.Header().Get("ETag") != a {
			t.Errorf("%s If-None-Match: %d, ETag %q", m, rec.Code, rec.Header().Get("ETag"))
		}
		checkSecurityHeaders(t, rec, "304")
	}
	for _, inm := range []string{`"other"`, `W/"other"`} {
		if rec := do(t, s, http.MethodGet, "/app.js", "If-None-Match", inm); rec.Code != http.StatusOK {
			t.Errorf("If-None-Match %s: %d", inm, rec.Code)
		}
	}
	if rec := do(t, s, http.MethodGet, "/app.js", "If-None-Match", `"x", `+a); rec.Code != http.StatusNotModified {
		t.Errorf("If-None-Match list: %d", rec.Code)
	}
	// If-None-Match wins over If-Modified-Since.
	if rec := do(t, s, http.MethodGet, "/app.js", "If-None-Match", `"other"`, "If-Modified-Since", time.Now().UTC().Format(http.TimeFormat)); rec.Code != http.StatusOK {
		t.Errorf("If-None-Match over If-Modified-Since: %d", rec.Code)
	}
	// A directory's index has the index file's ETag.
	if rec := do(t, s, http.MethodGet, "/", "If-None-Match", contentETag("<!doctype html><title>musth</title>")); rec.Code != http.StatusNotModified {
		t.Errorf("/ If-None-Match: %d", rec.Code)
	}
}

func TestStartRefusesABrokenTree(t *testing.T) {
	noIndex := writeTree(t)
	if err := os.Remove(filepath.Join(noIndex, "index.html")); err != nil {
		t.Fatal(err)
	}
	if _, err := newSite(noIndex, quiet); err == nil {
		t.Error("started without index.html")
	}
	if os.Geteuid() == 0 {
		t.Skip("root reads every file")
	}
	unreadable := writeTree(t)
	if err := os.Chmod(filepath.Join(unreadable, "fonts", "a", "a.ttf"), 0); err != nil {
		t.Fatal(err)
	}
	if _, err := newSite(unreadable, quiet); err == nil || !strings.Contains(err.Error(), "a.ttf") {
		t.Errorf("started with an unreadable file: %v", err)
	}
	if _, err := newSite(filepath.Join(t.TempDir(), "missing"), quiet); err == nil {
		t.Error("started without a directory")
	}
}

// A file that becomes unreadable while the server runs is a 500, logged
// with its path and the error; health fails once index.html is unreadable.
func TestUnreadableAtRunTime(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("root reads every file")
	}
	dir := writeTree(t)
	var logs bytes.Buffer
	s, err := newSite(dir, slog.New(slog.NewTextHandler(&logs, nil)))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	for _, name := range []string{"app.js", "index.html"} {
		if err := os.Chmod(filepath.Join(dir, name), 0); err != nil {
			t.Fatal(err)
		}
	}
	rec := do(t, s, http.MethodGet, "/app.js")
	if rec.Code != http.StatusInternalServerError || rec.Body.String() != "Internal Server Error\n" {
		t.Errorf("/app.js: %d %q", rec.Code, rec.Body.String())
	}
	checkSecurityHeaders(t, rec, "500")
	if !strings.Contains(logs.String(), "path=app.js") || !strings.Contains(logs.String(), "permission denied") {
		t.Errorf("log: %q", logs.String())
	}
	if strings.Contains(logs.String(), dir) {
		t.Errorf("log names the directory: %q", logs.String())
	}
	if rec := do(t, s, http.MethodGet, "/healthz"); rec.Code != http.StatusServiceUnavailable {
		t.Errorf("healthz with index.html unreadable: %d", rec.Code)
	}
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
	if rec := do(t, s, http.MethodGet, "/app.js", "If-None-Match", etag); rec.Code != http.StatusNotModified {
		t.Errorf("If-None-Match: %d", rec.Code)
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

func listen(t *testing.T) net.Listener {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	return ln
}

// startServe runs serve as run does: the page on a capped listener, health on
// a second one. The returned function stops it and returns serve's error.
func startServe(t *testing.T, s *site, conns int) (page, health string, stop func() error) {
	t.Helper()
	ln, hln := listen(t), listen(t)
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() {
		done <- serve(ctx, quiet, time.Second,
			endpoint{"page", limitListener(ln, conns), s},
			endpoint{"health", hln, s.healthOnly()})
	}()
	var once sync.Once
	var err error
	stop = func() error {
		once.Do(func() {
			cancel()
			select {
			case err = <-done:
			case <-time.After(5 * time.Second):
				err = errors.New("serve did not stop")
			}
		})
		return err
	}
	t.Cleanup(func() { stop() })
	return ln.Addr().String(), hln.Addr().String(), stop
}

func TestServeHealthcheckAndShutdown(t *testing.T) {
	s, _ := testSite(t)
	page, health, stop := startServe(t, s, maxConns)

	if err := healthcheck(context.Background(), health); err != nil {
		t.Fatalf("healthcheck: %v", err)
	}
	_, port, _ := net.SplitHostPort(health)
	if err := healthcheck(context.Background(), ":"+port); err != nil {
		t.Fatalf("healthcheck on :port: %v", err)
	}
	// /healthz stays on the page's listener too.
	if err := healthcheck(context.Background(), page); err != nil {
		t.Fatalf("healthcheck on the page's listener: %v", err)
	}
	if err := stop(); err != nil {
		t.Fatalf("serve: %v", err)
	}
	if err := healthcheck(context.Background(), health); err == nil {
		t.Fatal("healthcheck passed after shutdown")
	}
}

// The health listener serves /healthz and nothing else.
func TestHealthListenerServesOnlyHealthz(t *testing.T) {
	s, _ := testSite(t)
	h := s.healthOnly()
	if rec := do(t, h, http.MethodGet, "/healthz"); rec.Code != http.StatusOK || rec.Body.String() != "ok\n" {
		t.Errorf("/healthz: %d %q", rec.Code, rec.Body.String())
	}
	if rec := do(t, h, http.MethodHead, "/healthz"); rec.Code != http.StatusOK || rec.Body.Len() != 0 {
		t.Errorf("HEAD /healthz: %d", rec.Code)
	}
	for _, p := range []string{"/", "/index.html", "/app.js", "/healthz/", "/healthz/x", "/sub/"} {
		rec := do(t, h, http.MethodGet, p)
		if rec.Code != http.StatusNotFound || rec.Body.String() != "Not Found\n" {
			t.Errorf("%s: %d %q", p, rec.Code, rec.Body.String())
		}
		checkSecurityHeaders(t, rec, "health "+p)
	}
	rec := do(t, h, http.MethodPost, "/healthz")
	if rec.Code != http.StatusMethodNotAllowed || rec.Header().Get("Allow") != "GET, HEAD" {
		t.Errorf("POST /healthz: %d", rec.Code)
	}
}

// With the page's listener full of idle keep-alive connections, the health
// listener still answers at once.
func TestHealthAnswersWhilePageListenerIsFull(t *testing.T) {
	s, _ := testSite(t)
	const conns = 4
	page, health, _ := startServe(t, s, conns)

	for range conns {
		c, err := net.Dial("tcp", page)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { c.Close() })
		if _, err := io.WriteString(c, "GET /healthz HTTP/1.1\r\nHost: x\r\n\r\n"); err != nil {
			t.Fatal(err)
		}
		res, err := http.ReadResponse(bufio.NewReader(c), nil)
		if err != nil {
			t.Fatal(err)
		}
		_, _ = io.Copy(io.Discard, res.Body)
		res.Body.Close()
		if res.StatusCode != http.StatusOK || res.Close {
			t.Fatalf("keep-alive /healthz: %d, close %v", res.StatusCode, res.Close)
		}
	}

	// The page's listener is full: a new request waits.
	client := &http.Client{Timeout: 300 * time.Millisecond, Transport: &http.Transport{DisableKeepAlives: true}}
	if res, err := client.Get("http://" + page + "/healthz"); err == nil {
		res.Body.Close()
		t.Fatalf("page listener answered past its cap: %d", res.StatusCode)
	}
	// The health listener does not.
	for range 3 {
		start := time.Now()
		if err := healthcheck(context.Background(), health); err != nil {
			t.Fatalf("healthcheck while the page listener is full: %v", err)
		}
		if d := time.Since(start); d > time.Second {
			t.Errorf("healthcheck took %v", d)
		}
	}
}

func TestServerLimits(t *testing.T) {
	srv := newServer(http.NotFoundHandler(), quiet)
	if srv.ReadHeaderTimeout != 10*time.Second || srv.ReadTimeout != 20*time.Second ||
		srv.WriteTimeout != 30*time.Second || srv.IdleTimeout != 15*time.Second {
		t.Errorf("timeouts %v %v %v %v", srv.ReadHeaderTimeout, srv.ReadTimeout, srv.WriteTimeout, srv.IdleTimeout)
	}
	if srv.MaxHeaderBytes != 8<<10 {
		t.Errorf("MaxHeaderBytes %d", srv.MaxHeaderBytes)
	}
	if !srv.DisableGeneralOptionsHandler {
		t.Error("OPTIONS * is answered by the general handler")
	}
	if maxConns < 16 || maxConns > 1024 {
		t.Errorf("maxConns %d", maxConns)
	}
}

// Raw requests over a real server: OPTIONS * reaches the handler, and a
// header over the limit is refused.
func TestOverTheWire(t *testing.T) {
	s, _ := testSite(t)
	addr, _, _ := startServe(t, s, maxConns)

	raw := func(req string) *http.Response {
		t.Helper()
		c, err := net.Dial("tcp", addr)
		if err != nil {
			t.Fatal(err)
		}
		defer c.Close()
		if _, err := io.WriteString(c, req); err != nil {
			t.Fatal(err)
		}
		res, err := http.ReadResponse(bufio.NewReader(c), nil)
		if err != nil {
			t.Fatal(err)
		}
		_, _ = io.Copy(io.Discard, res.Body)
		res.Body.Close()
		return res
	}

	res := raw("OPTIONS * HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n")
	if res.StatusCode != http.StatusMethodNotAllowed || res.Header.Get("Allow") != "GET, HEAD" {
		t.Errorf("OPTIONS *: %d, Allow %q", res.StatusCode, res.Header.Get("Allow"))
	}
	for _, kv := range securityHeaders {
		if res.Header.Get(kv[0]) != kv[1] {
			t.Errorf("OPTIONS *: %s = %q", kv[0], res.Header.Get(kv[0]))
		}
	}

	big := "GET / HTTP/1.1\r\nHost: x\r\nX-Big: " + strings.Repeat("a", 12<<10) + "\r\nConnection: close\r\n\r\n"
	if res := raw(big); res.StatusCode != http.StatusRequestHeaderFieldsTooLarge {
		t.Errorf("12 KB header: %d", res.StatusCode)
	}
	long := "GET /" + strings.Repeat("a", 12<<10) + " HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n"
	if res := raw(long); res.StatusCode != http.StatusRequestHeaderFieldsTooLarge {
		t.Errorf("12 KB request line: %d", res.StatusCode)
	}
	if res := raw("GET /app.js HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n"); res.StatusCode != http.StatusOK || res.Header.Get("ETag") == "" {
		t.Errorf("GET /app.js: %d, ETag %q", res.StatusCode, res.Header.Get("ETag"))
	}
}

func TestLimitListener(t *testing.T) {
	inner, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	ln := limitListener(inner, 1)
	accepted := make(chan net.Conn, 2)
	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				close(accepted)
				return
			}
			accepted <- c
		}
	}()
	dial := func() net.Conn {
		c, err := net.Dial("tcp", inner.Addr().String())
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { c.Close() })
		return c
	}
	dial()
	first := <-accepted
	dial()
	select {
	case <-accepted:
		t.Fatal("a second connection was accepted while the first was open")
	case <-time.After(200 * time.Millisecond):
	}
	first.Close()
	first.Close() // a second Close does not free a second slot
	select {
	case c := <-accepted:
		c.Close()
	case <-time.After(5 * time.Second):
		t.Fatal("the second connection was not accepted after the first closed")
	}

	// Close ends an Accept that waits for a slot.
	dial()
	held := <-accepted
	defer held.Close()
	ln.Close()
	select {
	case _, ok := <-accepted:
		if ok {
			t.Fatal("accepted after Close")
		}
	case <-time.After(5 * time.Second):
		t.Fatal("Accept did not return after Close")
	}
}

func TestRunRefusesUnknownCommands(t *testing.T) {
	for _, args := range [][]string{{"nope"}, {"serve", "extra"}} {
		if err := run(context.Background(), args, io.Discard); err == nil {
			t.Errorf("%v: no error", args)
		}
	}
}

var realWeb = filepath.Join("..", "..", "web")

// realSite serves the repository's web/. It skips only when web/ is not
// there (the module copied on its own); a web/ the server refuses fails.
func realSite(t *testing.T) *site {
	t.Helper()
	if _, err := os.Stat(realWeb); errors.Is(err, fs.ErrNotExist) {
		t.Skip("web/ not found")
	}
	s, err := newSite(realWeb, quiet)
	if err != nil {
		t.Fatalf("web/: %v", err)
	}
	t.Cleanup(func() { s.Close() })
	return s
}

// The page is served as a static host would serve it: the token placeholder
// stays, so the page uses WebUSB.
func TestRealPageKeepsThePlaceholder(t *testing.T) {
	s := realSite(t)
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

// Every file of the real page (the image leaves out classic/) has a type of
// its own in the table and is served with it.
func TestEveryPageFileHasItsType(t *testing.T) {
	s := realSite(t)
	n := 0
	err := fs.WalkDir(os.DirFS(realWeb), ".", func(rel string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() && (rel == "classic" || strings.HasPrefix(d.Name(), ".") && rel != ".") {
			return fs.SkipDir
		}
		if d.IsDir() || strings.HasPrefix(d.Name(), ".") {
			return nil
		}
		n++
		want, ok := mimeTypes[strings.ToLower(path.Ext(rel))]
		if !ok {
			t.Errorf("%s: extension not in the table", rel)
			return nil
		}
		rec := do(t, s, http.MethodHead, "/"+rel)
		if rec.Code != http.StatusOK || rec.Header().Get("Content-Type") != want {
			t.Errorf("%s: %d %q, want %q", rel, rec.Code, rec.Header().Get("Content-Type"), want)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if n < 20 {
		t.Errorf("only %d files", n)
	}
}
