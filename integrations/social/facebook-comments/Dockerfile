ARG BUILDER_BASE=rocky-chatbotx-builder:tiktok-dm-scopes-oauth-state-20261105-hotfix
FROM ${BUILDER_BASE}
COPY enable-scopes.cjs /opt/importadora/enable-scopes.cjs
RUN node /opt/importadora/enable-scopes.cjs
