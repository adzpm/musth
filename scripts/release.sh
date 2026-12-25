#!/bin/sh
# Builds and pushes the musth image from this machine, for while the
# repository is private (its Actions do not run; .github/workflows/release.yml
# does the same once it is public):
#
#   scripts/release.sh X.Y.Z [--dry-run]
#
# Refuses unless the working tree is clean and HEAD carries the tag vX.Y.Z,
# pushed to origin. Runs the node, python and Go tests, builds the image for
# this machine's platform and scans it with Trivy (fixable HIGH/CRITICAL
# fail), then builds linux/amd64 and linux/arm64 and pushes
# registry.adz.pm/adzpm/musth:X.Y.Z, :X.Y and :X with the version and revision
# labels, and prints the digest to pin. It uses the docker login already on
# this machine; it never logs in and never prints credentials.
#
# --dry-run does all of that except the push (and only warns when the tag is
# not on origin yet).
set -eu

image=registry.adz.pm/adzpm/musth
platforms=linux/amd64,linux/arm64

usage() {
	echo "usage: scripts/release.sh X.Y.Z [--dry-run]" >&2
	exit 2
}

version=
dry=0
for arg in "$@"; do
	case "$arg" in
		--dry-run) dry=1 ;;
		[0-9]*.[0-9]*.[0-9]*) version=$arg ;;
		*) usage ;;
	esac
done
[ -n "$version" ] || usage
case "$version" in
	*[!0-9.]* | *.*.*.* | .* | *. | *..*) echo "release: $version is not X.Y.Z" >&2; exit 2 ;;
esac
major=${version%%.*}
minor=${version#*.}
minor=${minor%%.*}
tag=v$version

cd "$(dirname "$0")/.."

if [ -n "$(git status --porcelain --untracked-files=all)" ]; then
	echo "release: the working tree is not clean (untracked files count: they could enter the image)" >&2
	exit 1
fi
head=$(git rev-parse HEAD)
if [ "$(git rev-parse -q --verify "refs/tags/$tag^{commit}" 2>/dev/null || true)" != "$head" ]; then
	echo "release: HEAD does not carry the tag $tag" >&2
	exit 1
fi
# The commit the tag names on origin (the peeled line of an annotated tag,
# else the tag itself).
remote=$(git ls-remote origin "refs/tags/$tag" "refs/tags/$tag^{}" |
	awk -v t="refs/tags/$tag" '$2 == t "^{}" { peeled = $1 } $2 == t { plain = $1 } END { print (peeled != "" ? peeled : plain) }')
if [ "$remote" != "$head" ]; then
	if [ "$dry" = 1 ]; then
		echo "release: warning: $tag is not on origin at HEAD; a real release stops here" >&2
	else
		echo "release: $tag is not pushed to origin at HEAD (git push origin $tag)" >&2
		exit 1
	fi
fi

echo "== tests"
node --test tests/
python3 -m unittest tests.test_server
(cd docker/server && go vet ./... && go test ./...)

labels="--label org.opencontainers.image.version=$version --label org.opencontainers.image.revision=$head"

echo "== build for this machine and scan"
scan=musth-release-scan:$version
# shellcheck disable=SC2086
docker buildx build -f docker/Dockerfile $labels --load -t "$scan" .
trivy image --scanners vuln --ignore-unfixed --severity HIGH,CRITICAL --exit-code 1 "$scan"
docker image rm "$scan" >/dev/null

echo "== build $platforms"
meta=$(mktemp)
trap 'rm -f "$meta"' EXIT
if [ "$dry" = 1 ]; then
	# shellcheck disable=SC2086
	docker buildx build -f docker/Dockerfile $labels --platform "$platforms" .
	echo "dry run: built $image:$version, :$major.$minor, :$major for $platforms; nothing pushed"
	exit 0
fi
# shellcheck disable=SC2086
docker buildx build -f docker/Dockerfile $labels --platform "$platforms" \
	-t "$image:$version" -t "$image:$major.$minor" -t "$image:$major" \
	--metadata-file "$meta" --push .
digest=$(sed -n 's/.*"containerimage.digest": *"\(sha256:[0-9a-f]*\)".*/\1/p' "$meta" | head -n 1)
echo "pushed $image:$version (and :$major.$minor, :$major)"
echo "digest: $digest"
echo "pin:    $image:$version@$digest"
