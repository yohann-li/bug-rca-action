#!/usr/bin/env bash
# 沙箱入口（方案第 5.3 版 §4.3、§5.4）：校验 seed bundle → 容器内 --no-local clone → 容器侧断言 →
# 仓库准备脚本（M4）→ 记录 acpx 版本 → 写 /workspace/.rca/setup.json
set -euo pipefail
RCA=/workspace/.rca
mkdir -p "$RCA/evidence" "$RCA/out"
# Large tool state is per-analysis disk data, removed with the workspace volume.
# HOME remains the original bounded tmpfs; credentials and model keys are unchanged.
mkdir -p "$XDG_DATA_HOME" "$XDG_CACHE_HOME" "$XDG_CONFIG_HOME" "$XDG_STATE_HOME" "$TMPDIR" "$npm_config_cache" "$npm_config_store_dir"
: > "$RCA/repos.ndjson"

report() {
  jq -n --arg s "$1" --arg n "${2:-}" --slurpfile r "$RCA/repos.ndjson" \
    '{status:$s,note:$n,repos:$r}' > "$RCA/setup.json"
}
fail() { report failed "$1"; echo "setup failed: $1" >&2; exit 2; }

# TTL 看门狗（§3.3.3）：到期向 PID 1（tini）发 TERM，容器自行退出；本机隧道上的 docker wait 随之返回
( sleep "${RCA_TTL_SEC:?RCA_TTL_SEC 未设置}"; kill -TERM 1 ) &

IFS=',' read -ra ITEMS <<< "${RCA_REPOS:?RCA_REPOS 未设置}"   # "<repoKey>:<sha>"
[ "${#ITEMS[@]}" -eq 1 ] || fail "一期只支持单仓库（RCA_REPOS=${RCA_REPOS}）"

for item in "${ITEMS[@]}"; do
  repo="${item%%:*}"; sha="${item#*:}"; dir="/workspace/$repo"; bundle="/seed/$repo.bundle"
  [[ "$repo" =~ ^[A-Za-z0-9._-]+$ ]] || fail "仓库标识不合法：$repo"
  [[ "$sha" =~ ^[0-9a-f]{40}$ ]]     || fail "baseSha 不合法：$sha"
  [ -f "$bundle" ]                    || fail "seed bundle 不存在：$bundle"

  # Production helper is exercised by prepare-repo.test.mjs with real Git, outside any repository.
  /usr/local/bin/prepare-repo.sh "$bundle" "$sha" "$dir" "${RCA_SEED_SHA256:?RCA_SEED_SHA256 未设置}" \
    || fail "seed 准备失败：请检查 setup 日志中的 hash、完整性或历史隔离错误"

  install=skipped; url=""; note=""
  if [ -x "/etc/rca/repos/$repo.setup.sh" ]; then
    # 项目准备脚本（M4）：输出一行 JSON {"install":"ok|failed","devServerUrl":"...","note":"..."}
    out=$("/etc/rca/repos/$repo.setup.sh" "$dir" 2>> "$RCA/setup.log" \
      || echo '{"install":"failed","devServerUrl":null,"note":"见 /workspace/.rca/setup.log"}')
    install=$(jq -r '.install // "failed"' <<< "$out")
    url=$(jq -r '.devServerUrl // ""' <<< "$out")
    note=$(jq -r '.note // ""' <<< "$out")
  fi
  jq -nc --arg k "$repo" --arg h "$sha" --arg i "$install" --arg u "$url" --arg n "$note" \
    '{repoKey:$k,headSha:$h,install:$i,devServerUrl:(if $u=="" then null else $u end),note:$n}' \
    >> "$RCA/repos.ndjson"
done

unset RCA_SEED_SHA256
node -p "require('/opt/rca/acpx/node_modules/acpx/package.json').version" > "$RCA/acpx-version.txt"
report ready
exec sleep infinity
