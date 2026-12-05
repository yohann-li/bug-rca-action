#!/usr/bin/env bash
# Standalone so the exact container path can be regression-tested with real git.
set -euo pipefail
bundle="$1"; sha="$2"; dir="$3"; expected="$4"
fail() { echo "$1" >&2; exit 2; }
[[ "$sha" =~ ^[0-9a-f]{40}$ ]] || fail 'baseSha 不合法'
[ "$(sha256sum "$bundle" | cut -d' ' -f1)" = "$expected" ] || fail 'seed bundle 的 sha256 不一致'
verify_dir=$(mktemp -d)
trap 'rm -rf -- "$verify_dir"' EXIT
git init --quiet --bare "$verify_dir" || fail '无法建立 bundle 校验仓库'
git -C "$verify_dir" bundle verify --quiet "$bundle" > /dev/null 2>&1 || fail 'seed bundle 校验失败'
[ "$(git bundle list-heads "$bundle")" = "$sha refs/heads/rca-base" ] || fail 'seed bundle 的 ref 与 baseSha 不一致'
git -c core.autocrlf=false clone --quiet --no-local --no-checkout "$bundle" "$dir" || fail 'clone seed 失败'
git -C "$dir" -c core.autocrlf=false checkout --quiet --detach "$sha" || fail 'checkout baseSha 失败'
git -C "$dir" remote remove origin
while IFS= read -r ref; do git -C "$dir" update-ref -d "$ref"; done < <(git -C "$dir" for-each-ref --format='%(refname)')
git -C "$dir" reflog expire --expire=now --all
[ "$(git -C "$dir" rev-parse HEAD)" = "$sha" ] || fail 'HEAD 与 baseSha 不一致'
[ -z "$(git -C "$dir" for-each-ref)" ] || fail '副本里残留了 ref'
[ -z "$(git -C "$dir" remote)" ] || fail '副本里残留了 remote'
[ "$(git -C "$dir" rev-list --all | sort)" = "$(git -C "$dir" rev-list "$sha" | sort)" ] || fail '副本含有 baseSha 之外提交'
[ -z "$(git -C "$dir" status --porcelain)" ] || fail '检出后工作区不干净'
[ -z "$(git -C "$dir" fsck --unreachable --no-reflogs 2>/dev/null)" ] || fail '副本含有不可达对象'
