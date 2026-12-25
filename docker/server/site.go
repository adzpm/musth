package main

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"os"
	"path"
	"strings"
	"time"
)

const healthPath = "/healthz"

// The headers every response carries. The page's own meta tag holds the full
// content security policy; the header adds what a meta tag cannot say
// (frame-ancestors) and repeats object-src and base-uri, so the two together
// allow exactly what the meta tag allows. WebUSB stays available to the page
// itself (usb=(self)). no-cache: the page is ES modules without hashed names,
// so every file is revalidated against its ETag, a hash of its content, and
// modules of two versions never mix, also after a rollback to an older image.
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

// A file the site serves, as found when the server started.
type file struct {
	etag    string
	modTime time.Time
	ctype   string
}

// site serves one directory read-only: GET and HEAD only, no listings, a
// directory's index.html at its path with a slash, a plain 404 otherwise.
//
// The directory is read once at start: every regular file is hashed for its
// ETag, and only those files and the directories that hold them are served.
// Hidden names (a leading dot) and symbolic links are not part of the site, so
// a link can neither leave the directory nor reach a hidden file. A file that
// cannot be read, or a missing index.html, stops the start; the server's files
// do not change while it runs (the image is read-only). os.Root keeps every
// open inside the directory.
type site struct {
	root  *os.Root
	files map[string]file
	dirs  map[string]bool
	log   *slog.Logger
}

func newSite(dir string, log *slog.Logger) (*site, error) {
	root, err := os.OpenRoot(dir)
	if err != nil {
		return nil, err
	}
	s := &site{root: root, files: map[string]file{}, dirs: map[string]bool{".": true}, log: log}
	if err := s.scan(); err != nil {
		root.Close()
		return nil, err
	}
	if _, ok := s.files["index.html"]; !ok {
		root.Close()
		return nil, fmt.Errorf("%s: no index.html", dir)
	}
	return s, nil
}

func (s *site) scan() error {
	return fs.WalkDir(s.root.FS(), ".", func(rel string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if rel != "." && strings.HasPrefix(d.Name(), ".") {
			if d.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		switch {
		case d.IsDir():
			s.dirs[rel] = true
		case d.Type().IsRegular():
			etag, modTime, err := s.hash(rel)
			if err != nil {
				return err
			}
			ctype, ok := mimeTypes[strings.ToLower(path.Ext(rel))]
			if !ok {
				ctype = defaultType
			}
			s.files[rel] = file{etag: etag, modTime: modTime, ctype: ctype}
		}
		// Symbolic links and other special files are not served.
		return nil
	})
}

// hash gives a strong ETag from the file's content (the first 16 bytes of its
// SHA-256) and its modification time.
func (s *site) hash(rel string) (string, time.Time, error) {
	f, err := s.root.Open(rel)
	if err != nil {
		return "", time.Time{}, err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return "", time.Time{}, err
	}
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", time.Time{}, fmt.Errorf("read %s: %w", rel, err)
	}
	return `"` + hex.EncodeToString(h.Sum(nil)[:16]) + `"`, info.ModTime(), nil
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
		s.health(w, r)
		return
	}

	clean := path.Clean("/" + r.URL.Path)
	rel := strings.TrimPrefix(clean, "/")
	if rel == "" {
		rel = "."
	}
	slash := strings.HasSuffix(r.URL.Path, "/")
	if s.dirs[rel] {
		// A directory is served as its index.html, only at its path with the
		// slash; without it, a redirect to it (relative links in the page
		// resolve against the slash).
		if !slash {
			target := clean + "/"
			if clean == "/" {
				target = "/"
			}
			if r.URL.RawQuery != "" {
				target += "?" + r.URL.RawQuery
			}
			http.Redirect(w, r, target, http.StatusMovedPermanently)
			return
		}
		rel = path.Join(rel, "index.html")
	} else if slash {
		// A file is never served at a path with a trailing slash: relative
		// links in it would resolve below the file.
		plain(w, http.StatusNotFound)
		return
	}
	info, ok := s.files[rel]
	if !ok {
		plain(w, http.StatusNotFound)
		return
	}
	f, err := s.root.Open(rel)
	if err != nil {
		// Only files read at start are served, so this is the filesystem
		// failing under the server: logged (path and error only), and a 500.
		s.log.Error("open failed", "path", rel, "err", errorText(err))
		plain(w, http.StatusInternalServerError)
		return
	}
	defer f.Close()
	h.Set("Content-Type", info.ctype)
	h.Set("ETag", info.etag)
	http.ServeContent(w, r, "", info.modTime, f)
}

// healthOnly serves /healthz and nothing else, with the same headers; it is
// the handler of the health listener.
func (s *site) healthOnly() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		for _, kv := range securityHeaders {
			h.Set(kv[0], kv[1])
		}
		switch {
		case r.Method != http.MethodGet && r.Method != http.MethodHead:
			h.Set("Allow", "GET, HEAD")
			plain(w, http.StatusMethodNotAllowed)
		case r.URL.Path != healthPath:
			plain(w, http.StatusNotFound)
		default:
			s.health(w, r)
		}
	})
}

// health answers ok while the page's index.html can still be opened.
func (s *site) health(w http.ResponseWriter, r *http.Request) {
	f, err := s.root.Open("index.html")
	if err != nil {
		s.log.Error("health: index.html unreadable", "err", errorText(err))
		plain(w, http.StatusServiceUnavailable)
		return
	}
	f.Close()
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	if r.Method == http.MethodGet {
		_, _ = io.WriteString(w, "ok\n")
	}
}

// errorText is the error without the path os.Root puts in front of it.
func errorText(err error) string {
	var pe *fs.PathError
	if errors.As(err, &pe) {
		return pe.Err.Error()
	}
	return err.Error()
}

// plain answers with a short text body naming the status, nothing else.
func plain(w http.ResponseWriter, code int) {
	h := w.Header()
	h.Set("Content-Type", "text/plain; charset=utf-8")
	h.Del("Content-Length")
	h.Del("ETag")
	w.WriteHeader(code)
	_, _ = io.WriteString(w, http.StatusText(code)+"\n")
}
