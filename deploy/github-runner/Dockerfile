# GitHub Actions 自架 runner（ops 10.0.1.42），只負責 ssh teams-deploy "deploy <版本>"。官方映像沒有 ssh client，補上。
FROM ghcr.io/actions/actions-runner:2.338.0
USER root
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssh-client \
 && rm -rf /var/lib/apt/lists/*
COPY --chmod=755 entrypoint.sh /entrypoint.sh
USER runner
ENTRYPOINT ["/entrypoint.sh"]