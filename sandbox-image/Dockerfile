# 缺陷归因一次性沙箱镜像（方案第 5.3 版 §5.2）。在 mt 上由 build-remote.sh 构建，不在本机构建。
FROM node:24-bookworm-slim

# CLI 和浏览器工具版本由 build-remote.sh 以 --build-arg 传入
ARG CLAUDE_CODE_VERSION
ARG PLAYWRIGHT_MCP_VERSION
ARG PLAYWRIGHT_VERSION
ARG MCP_SDK_VERSION=1.32.2
ARG PNPM_VERSION=11.7.0
ARG DEBIAN_MIRROR=http://deb.debian.org

RUN test -n "$CLAUDE_CODE_VERSION" && test -n "$PLAYWRIGHT_MCP_VERSION" && test -n "$PLAYWRIGHT_VERSION" \
 || { echo "缺少 CLAUDE_CODE_VERSION / PLAYWRIGHT_MCP_VERSION / PLAYWRIGHT_VERSION：请用 build-remote.sh 构建" >&2; exit 1; }

RUN sed -i "s@http://deb.debian.org@${DEBIAN_MIRROR}@g" /etc/apt/sources.list.d/debian.sources \
 && apt-get -o Acquire::Retries=2 -o Acquire::http::Timeout=30 update \
 && apt-get install -y --no-install-recommends git openssh-client netcat-openbsd ca-certificates curl jq procps ripgrep tini util-linux bubblewrap \
 && rm -rf /var/lib/apt/lists/*

ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
# pnpm 用 corepack 固定版本；COREPACK_HOME 放在镜像层：运行时 /home/node 是空 tmpfs，根文件系统只读
ENV COREPACK_HOME=/opt/corepack COREPACK_ENABLE_DOWNLOAD_PROMPT=0
COPY acpx/package.json acpx/package-lock.json /opt/rca/acpx/
ARG RCA_INSTALL_CHROMIUM=1
ARG ACPX_REFRESH
RUN test -n "$ACPX_REFRESH" \
      || { echo '缺少 ACPX_REFRESH：请用 build-remote.sh 刷新 acpx 版本' >&2; exit 1; }; \
    npm install --prefix /opt/rca/acpx --package-lock-only --save-exact --ignore-scripts --prefer-online \
      --no-audit --no-fund --fetch-timeout=60000 --fetch-retries=1 --cache /tmp/rca-acpx-npm-cache \
      acpx@latest "@anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}" "@playwright/mcp@${PLAYWRIGHT_MCP_VERSION}" \
      "@modelcontextprotocol/sdk@${MCP_SDK_VERSION}" "playwright@${PLAYWRIGHT_VERSION}" \
 && npm ci --prefix /opt/rca/acpx --no-audit --no-fund \
      --fetch-timeout=60000 --fetch-retries=1 --cache /tmp/rca-acpx-npm-cache \
 && ln -s /opt/rca/acpx/node_modules/.bin/claude /usr/local/bin/claude \
 && ln -s /opt/rca/acpx/node_modules/.bin/codex /usr/local/bin/codex \
 && codex --version \
 && test "$(claude --version | cut -d' ' -f1)" = "$CLAUDE_CODE_VERSION" \
 && node -e 'const path = require("node:path"); const mcp = require.resolve("@playwright/mcp", { paths: ["/opt/rca/acpx"] }); const browser = require.resolve("playwright/package.json", { paths: [path.dirname(mcp)] }); if (require(browser).version !== process.argv[1]) throw Error("Playwright MCP and Chromium installer use different Playwright versions");' "$PLAYWRIGHT_VERSION" \
 && { test "$RCA_INSTALL_CHROMIUM" = 0 || /opt/rca/acpx/node_modules/.bin/playwright install --with-deps chromium; } \
 && chmod -R a+rX /opt/rca/acpx \
 && npm cache clean --cache /tmp/rca-acpx-npm-cache --force

RUN corepack enable \
 && corepack prepare "pnpm@${PNPM_VERSION}" --activate \
 && chmod -R a+rX /opt/corepack

COPY playwright-mcp.json /etc/rca/
COPY entrypoint.sh rca-collect.sh prepare-repo.sh /usr/local/bin/
COPY repos/ /etc/rca/repos/
# .gitattributes 已强制 LF；这里再兜底去掉 CR（构建上下文来自 Windows 工作区）
RUN sed -i 's/\r$//' /usr/local/bin/*.sh \
 && find /etc/rca/repos -name '*.sh' -exec sed -i 's/\r$//' {} + \
 && chmod 0555 /usr/local/bin/entrypoint.sh /usr/local/bin/rca-collect.sh /usr/local/bin/prepare-repo.sh \
 && find /etc/rca/repos -name '*.sh' -exec chmod 0555 {} + \
 && ln -s /usr/local/bin/rca-collect.sh /usr/local/bin/rca-collect \
 && mkdir -p /workspace /seed \
 && chown node:node /workspace

ENV NODE_PATH=/opt/rca/acpx/node_modules \
    HOME=/home/node \
    XDG_DATA_HOME=/workspace/.rca/runtime/data \
    XDG_CACHE_HOME=/workspace/.rca/runtime/cache \
    XDG_CONFIG_HOME=/workspace/.rca/runtime/config \
    XDG_STATE_HOME=/workspace/.rca/runtime/state \
    TMPDIR=/workspace/.rca/runtime/tmp \
    npm_config_cache=/workspace/.rca/runtime/npm-cache \
    npm_config_store_dir=/workspace/.rca/runtime/pnpm-store \
    npm_config_ignore_scripts=true \
    HUSKY=0

USER node
WORKDIR /workspace
ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/entrypoint.sh"]
