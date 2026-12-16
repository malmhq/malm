# Appended to the shared runtime base and the reviewer's agent CLI install.
FROM runtime-base
COPY review-install.sh review-adapter.py model-proxy.py opencode_backend.py /opt/malm/
ARG PACKAGE
RUN bash /opt/malm/review-install.sh "$PACKAGE"
# The reviewer's agent CLI layer.
# The build context's files arrive private to root; the reviewer runs as malm.
RUN chmod -R a+rX /opt/malm
ENV HOME=/review/home REWARDKIT_LOG_DIR=/review/logs LITELLM_LOCAL_MODEL_COST_MAP=True LANG=C.UTF-8
WORKDIR /review
