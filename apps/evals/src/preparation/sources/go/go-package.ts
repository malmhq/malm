import type { EvalSource } from '@malm/eval-contracts';
import { buildToolchains, mcpReadinessRecipe } from '../../runtime/build-source-image.ts';

/** A Go command package as the isolated builder compiles it. */
export const goPackageRecipe = (
  source: Extract<EvalSource, { kind: 'go' }>,
  command: string,
  baseStage: string,
) => {
  const binary = `/candidate/${command}`;
  return `FROM ${buildToolchains.go} AS build
ENV CGO_ENABLED=0 GOTOOLCHAIN=local GOBIN=/candidate GOPROXY=https://proxy.golang.org GOSUMDB=sum.golang.org
RUN ${JSON.stringify(['go', 'install', `${source.package}@${source.version}`])}
RUN ${JSON.stringify(['test', '-x', binary])}
RUN go version -m ${binary} > /go-build.txt
FROM ${baseStage}
USER root
RUN ! command -v ${command}
COPY --from=build ${binary} /opt/malm/candidate-bin/${command}
COPY --from=build /go-build.txt /opt/malm/go-build.txt
ENV PATH="/opt/malm/candidate-bin:$PATH"
${mcpReadinessRecipe}`;
};
