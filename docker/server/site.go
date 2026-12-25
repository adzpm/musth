package main

import (
	"errors"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path"
	"strings"
)

const healthPath = "/healthz"

// The headers every response carries. The page's own meta tag holds the full
// content security policy; the header adds what a meta tag cannot say
// (frame-ancestors) and repeats object-src and base-uri, so the two together
// allow exactly what the meta tag allows. WebUSB stays available to the page
// itself (usb=(self)). no-cache: the page is ES modules without hashed names,
// so every file is revalidated (ETag, Last-Modified) and modules of two
// versions never mix.
var securityHeaders = [][2]string{
	{"Strict-Transport-Security", "max-age=31536000"},
	{"X-Content-Type-Options", "nosniff"},
	{"X-Frame-Options", "DENY"},
	{"Referrer-Policy", "no-referrer"},
	{"Cross-Origin-Opener-Policy", "same-origin"},
	{"Cross-Origin-Resource-Policy", "same-origin"},
	{"Permissions-Policy", "usb=(self), camera=(), microphone=(), geolocation=()"},
	{"Content-Security-Policy", "frame-ancestors 'none'; object-src 'none'; base-uri 'none'"},
	{"Cache-Control", "no-cache"},
}

// Types by extension, so nothing depends on sniffing or on an OS database
// (distroless has none).
var mimeTypes = map[string]string{
	".html":        "text/html; charset=utf-8",
	".js":          "text/javascript; charset=utf-8",
	".mjs":         "text/javascript; charset=utf-8",
	".css":         "text/css; charset=utf-8",
	".json":        "application/json",
	".txt":         "text/plain; charset=utf-8",
	".ttf":         "font/ttf",
	".otf":         "font/otf",
	".woff":        "font/woff",
	".woff2":       "font/woff2",
	".svg":         "image/svg+xml",
	".png":         "image/png",
	".webp":        "image/webp",
	".ico":         "image/x-icon",
	".wasm":        "application/wasm",
	".webmanifest": "application/manifest+json",
	".gz":          "application/gzip",
}

const defaultType = "application/octet-stream"

// site serves one directory read-only: GET and HEAD only, no listings, a
// directory's index.html at its path with a slash, a plain 404 otherwise.
// os.Root keeps every open inside the directory, symlinks included.
type site struct {
	root *os.Root
}

func newSite(dir string) (*site, error) {
	root, err := os.OpenRoot(dir)
	if err != nil {
		return nil, err
	}
	return &site{root: root}, nil
}

func (s *site) Close() error { return s.root.Close() }

func (s *site) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	h := w.Header()
	for _, kv := range securityHeaders {
		h.Set(kv[0], kv[1])
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		h.Set("Allow", "GET, HEAD")
		plain(w, http.StatusMethodNotAllowed)
		return
	}
	if r.URL.Path == healthPath {
		h.Set("Content-Type", "text/plain; charset=utf-8")
		w.WriteHeader(http.StatusOK)
		if r.Method == http.MethodGet {
			_, _ = io.WriteString(w, "ok\n")
		}
		return
	}

	clean := path.Clean("/" + r.URL.Path)
	rel := strings.TrimPrefix(clean, "/")
	for _, part := range strings.Split(rel, "/") {
		if strings.HasPrefix(part, ".") {
			plain(w, http.StatusNotFound)
			return
		}
	}
	if rel == "" {
		rel = "."
	}
	info, err := s.root.Stat(rel)
	if err != nil {
		plain(w, http.StatusNotFound)
		return
	}
	if info.IsDir() {
		// A directory is served as its index.html, only at its path with
		// the slash; without it, a redirect to it (relative links in the page
		// resolve against the slash).
		if !strings.HasSuffix(r.URL.Path, "/") {
			target := clean + "/"
			if r.URL.RawQuery != "" {
				target += "?" + r.URL.RawQuery
			}
			http.Redirect(w, r, target, http.StatusMovedPermanently)
			return
		}
		rel = path.Join(rel, "index.html")
		info, err = s.root.Stat(rel)
		if err != nil || info.IsDir() {
			plain(w, http.StatusNotFound)
			return
		}
	}
	if !info.Mode().IsRegular() {
		plain(w, http.StatusNotFound)
		return
	}
	f, err := s.root.Open(rel)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) || errors.Is(err, fs.ErrPermission) {
			plain(w, http.StatusNotFound)
			return
		}
		plain(w, http.StatusInternalServerError)
		return
	}
	defer f.Close()
	ctype, ok := mimeTypes[strings.ToLower(path.Ext(rel))]
	if !ok {
		ctype = defaultType
	}
	h.Set("Content-Type", ctype)
	http.ServeContent(w, r, "", info.ModTime(), f)
}

// plain answers with a short text body naming the status, nothing else.
func plain(w http.ResponseWriter, code int) {
	h := w.Header()
	h.Set("Content-Type", "text/plain; charset=utf-8")
	h.Del("Content-Length")
	w.WriteHeader(code)
	_, _ = io.WriteString(w, http.StatusText(code)+"\n")
}
