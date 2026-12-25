#!/bin/sh
# Checks a running musth server (the container image) from outside:
#
#   scripts/check-image.sh http://127.0.0.1:8080 [http://127.0.0.1:8081]
#
# Status, the security headers on every kind of response, the MIME types of
# the page's file kinds, the ETag and a 304 for it, /healthz, 404s (a missing
# file, a file path with a trailing slash, web/classic/ absent), a 405, and the
# token placeholder left for WebUSB. With a second URL, the health listener
# too: /healthz there, and a 404 for anything else. Reports every difference,
# then exits 1 if there was one.
set -eu

base=${1:?usage: scripts/check-image.sh BASE_URL [HEALTH_URL]}
base=${base%/}
health=${2:-}
health=${health%/}
fail=0

headers() {
	if [ "$1" = HEAD ]; then
		curl -sS -I "$base$2" | tr -d '\r'
	else
		curl -sS -o /dev/null -D - -X "$1" "$base$2" | tr -d '\r'
	fi
}
status() { printf '%s\n' "$1" | sed -n '1s/^HTTP\/[0-9.]* \([0-9]*\).*/\1/p'; }
field() { printf '%s\n' "$1" | grep -i "^$2:" | head -n 1 | sed 's/^[^:]*: *//'; }

expect() { # method path status content-type-or-empty
	h=$(headers "$1" "$2")
	got=$(status "$h")
	if [ "$got" != "$3" ]; then
		echo "FAIL $1 $2: status $got, want $3"
		fail=1
		return
	fi
	if [ -n "$4" ] && [ "$(field "$h" Content-Type)" != "$4" ]; then
		echo "FAIL $1 $2: Content-Type $(field "$h" Content-Type), want $4"
		fail=1
	fi
	while IFS='|' read -r name want; do
		if [ "$(field "$h" "$name")" != "$want" ]; then
			echo "FAIL $1 $2: $name '$(field "$h" "$name")', want '$want'"
			fail=1
		fi
	done <<'HEADERS'
Strict-Transport-Security|max-age=31536000
X-Content-Type-Options|nosniff
X-Frame-Options|DENY
Referrer-Policy|no-referrer
Cross-Origin-Opener-Policy|same-origin
Cross-Origin-Resource-Policy|same-origin
Permissions-Policy|usb=(self), camera=(), microphone=(), geolocation=()
Content-Security-Policy|frame-ancestors 'none'; object-src 'none'; base-uri 'none'
Cache-Control|no-cache
HEADERS
	echo "ok   $1 $2 -> $got $(field "$h" Content-Type)"
}

expect GET / 200 'text/html; charset=utf-8'
expect HEAD /index.html 200 'text/html; charset=utf-8'
expect GET /app.js 200 'text/javascript; charset=utf-8'
expect GET /console-rules.json 200 'application/json'
expect GET /variants/index.json 200 'application/json'
expect GET /fonts/lato/Lato-Regular.ttf 200 'font/ttf'
expect GET /style.css 200 'text/css; charset=utf-8'
expect GET /fonts/lato/OFL.txt 200 'text/plain; charset=utf-8'
expect GET /healthz 200 'text/plain; charset=utf-8'
expect GET /nope 404 'text/plain; charset=utf-8'
expect GET /classic/ 404 'text/plain; charset=utf-8'
expect GET /app.js/ 404 'text/plain; charset=utf-8'
expect POST / 405 'text/plain; charset=utf-8'

if [ "$(curl -sS -X POST -o /dev/null -D - "$base/" | tr -d '\r' | grep -i '^Allow:' | sed 's/^[^:]*: *//')" != 'GET, HEAD' ]; then
	echo "FAIL POST /: Allow is not 'GET, HEAD'"
	fail=1
fi
# A strong ETag from the content, and a 304 for it.
etag=$(field "$(headers GET /app.js)" ETag)
case "$etag" in
	'"'[0-9a-f]*'"') ;;
	*) echo "FAIL GET /app.js: ETag '$etag' is not a strong hash"; fail=1 ;;
esac
code=$(curl -sS -o /dev/null -w '%{http_code}' -H "If-None-Match: $etag" "$base/app.js")
if [ "$code" != 304 ]; then
	echo "FAIL GET /app.js with If-None-Match: status $code, want 304"
	fail=1
else
	echo "ok   GET /app.js If-None-Match -> 304"
fi
if [ "$(curl -sS "$base/healthz")" != ok ]; then
	echo "FAIL /healthz: body is not ok"
	fail=1
fi
if [ -n "$health" ]; then
	if [ "$(curl -sS "$health/healthz")" != ok ]; then
		echo "FAIL health listener /healthz: body is not ok"
		fail=1
	else
		echo "ok   health listener GET /healthz -> ok"
	fi
	for p in / /index.html /app.js; do
		code=$(curl -sS -o /dev/null -w '%{http_code}' "$health$p")
		if [ "$code" != 404 ]; then
			echo "FAIL health listener GET $p: status $code, want 404"
			fail=1
		fi
	done
fi
# Served as a static host serves it: the placeholder stays, so the page uses WebUSB.
if ! curl -sS "$base/" | grep -q '__MUSTH_TOKEN__'; then
	echo "FAIL /: the token placeholder is not in the page"
	fail=1
fi
exit "$fail"
