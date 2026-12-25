#!/bin/sh
# Rehearses a release on this machine. It never pushes and never logs in: a
# release happens only through .github/workflows/release.yml, when a tag
# vX.Y.Z is pushed to GitHub.
#
#   scripts/rehearse-release.sh [REF]      (default HEAD)
#
# Works on the tracked files of REF only (a git archive export: nothing
# uncommitted or untracked enters). Runs the node, python and Go tests there,
# builds the image for this machine's platform, runs it read-only with no
# capabilities and checks it with scripts/check-image.sh, scans it with Trivy
# (fixable HIGH/CRITICAL fail), then builds linux/amd64 and linux/arm64
# without output. Warns when REF is not on origin/main as this clone knows it
# (the release workflow refuses such a tag). Removes what it created: the
# export, the container musth-rehearsal-<commit> and the image
# musth-rehearsal:<commit>.
set -eu

ref=${1:-HEAD}
[ $# -le 1 ] || { echo "usage: scripts/rehearse-release.sh [REF]" >&2; exit 2; }

cd "$(dirname "$0")/.."
commit=$(git rev-parse --verify "$ref^{commit}")
short=$(git rev-parse --short=12 "$commit")
image=musth-rehearsal:$short
container=musth-rehearsal-$short
platforms=linux/amd64,linux/arm64

if [ "$ref" = HEAD ] && [ -n "$(git status --porcelain --untracked-files=all)" ]; then
	echo "rehearse: warning: uncommitted or untracked changes are not part of the rehearsal" >&2
fi
if ! git merge-base --is-ancestor "$commit" refs/remotes/origin/main 2>/dev/null; then
	echo "rehearse: warning: $short is not on origin/main; the release workflow would refuse its tag" >&2
fi

work=$(mktemp -d)
cleanup() {
	docker rm -f "$container" >/dev/null 2>&1 || true
	docker image rm "$image" >/dev/null 2>&1 || true
	rm -rf "$work"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

git archive "$commit" | tar -x -C "$work"
cd "$work"
echo "== rehearsing $short from tracked files"

echo "== tests"
node --test 'tests/*.test.mjs'
python3 -m unittest tests.test_server
(cd docker/server && go vet ./... && go test -race ./...)

echo "== image for this machine"
docker buildx build -f docker/Dockerfile --load -t "$image" .
docker run -d --rm --name "$container" --read-only \
	--cap-drop ALL --security-opt no-new-privileges \
	-p 127.0.0.1::8080 -p 127.0.0.1::8081 "$image" >/dev/null
addr=$(docker port "$container" 8080/tcp | head -n 1)
health=$(docker port "$container" 8081/tcp | head -n 1)
i=0
until [ "$(docker inspect -f '{{.State.Health.Status}}' "$container")" = healthy ]; do
	i=$((i + 1))
	if [ "$i" -gt 30 ]; then
		docker logs "$container" >&2
		echo "rehearse: the container did not become healthy" >&2
		exit 1
	fi
	sleep 1
done
scripts/check-image.sh "http://$addr" "http://$health"
docker rm -f "$container" >/dev/null

echo "== scan"
trivy image --scanners vuln --ignore-unfixed --severity HIGH,CRITICAL --exit-code 1 "$image"

echo "== build $platforms (no output)"
docker buildx build -f docker/Dockerfile --platform "$platforms" .

echo "rehearsal of $short passed; nothing was pushed"
