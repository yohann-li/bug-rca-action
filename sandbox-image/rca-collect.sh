#!/usr/bin/env bash
# 收集调试产物（方案 §5.4）：每个仓库生成相对 baseSha 的 diff（含未跟踪文件，排除 node_modules 与
# **/.env.local），写到 /workspace/.rca/out/<repo>.diff；证据文件留在 /workspace/.rca/evidence/。
# 截断（200 KB）在 server 端做（runner 用 head -c 读回）。
set -euo pipefail
RCA=/workspace/.rca
mkdir -p "$RCA/out"
IFS=',' read -ra ITEMS <<< "${RCA_REPOS:?RCA_REPOS 未设置}"
for item in "${ITEMS[@]}"; do
  repo="${item%%:*}"; sha="${item#*:}"; dir="/workspace/$repo"
  [ -d "$dir/.git" ] || { : > "$RCA/out/$repo.diff"; continue; }
  # intent-to-add：让未跟踪文件也出现在 diff 里（不改变文件内容）
  git -C "$dir" add -N . > /dev/null 2>&1 || true
  git -C "$dir" -c core.quotepath=false diff "$sha" -- . \
    ':(exclude)node_modules' ':(exclude)**/node_modules' ':(exclude)**/.env.local' \
    > "$RCA/out/$repo.diff"
done
# Native Playwright files are nested; retain the complete tree (including partial
# live traces after cancellation) as one evidence artifact without editing it.
if [ -d "$RCA/frontend-observability" ]; then
  for program in "$RCA/runtime/transport/"*/frontend-observability.cjs; do
    [ -f "$program" ] || continue
    if [ -f "${program%/*}/frontend-options.json" ]; then
      node "$program" stop "${program%/*}/frontend-options.json" || true
    fi
  done
  tar -C "$RCA" -czf "$RCA/evidence/frontend-observability.tar.gz" frontend-observability
  for program in "$RCA/runtime/transport/"*/frontend-observability.cjs; do
    [ -f "$program" ] || continue
    node "$program" summary "$RCA/frontend-observability" > "$RCA/evidence/frontend-observability.json"
    break
  done
fi
ls -1 "$RCA/evidence" 2> /dev/null || true
