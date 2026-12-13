import type { EvalSource } from '@malm/eval-contracts';
import { buildToolchains, mcpReadinessRecipe } from '../../runtime/build-source-image.ts';

/** A pinned Rust crate as the isolated builder compiles it. */
export const rustCrateRecipe = (
  source: Extract<EvalSource, { kind: 'cargo' }>,
  command: string,
  baseStage: string,
) => {
  const binary = `/opt/malm/candidate-bin/${command}`;
  return `FROM ${buildToolchains.rust} AS build
RUN curl --fail --location --proto '=https' --proto-redir '=https' https://static.crates.io/crates/${source.package}/${source.package}-${source.version}.crate --output /package.crate
RUN mkdir /source /reports && tar -xzf /package.crate -C /source && cp /source/${source.package}-${source.version}/Cargo.lock /reports/Cargo.lock
RUN ${JSON.stringify(['cargo', 'install', '--locked', '--version', `=${source.version}`, '--bin', command, '--root', '/candidate', source.package])}
RUN cmp /package.crate /usr/local/cargo/registry/cache/*/${source.package}-${source.version}.crate
RUN rustc --version > /reports/toolchain.txt && cp /candidate/.crates2.json /reports/install.json && sha256sum /package.crate > /reports/source-sha256.txt
FROM ${baseStage}
USER root
RUN ! command -v ${command}
COPY --from=build /candidate/bin/${command} ${binary}
COPY --from=build /reports/ /opt/malm/rust-build/
COPY --from=build /package.crate /opt/malm/rust-build/package.crate
RUN ldd ${binary} > /tmp/candidate-libraries.txt 2>&1; ! grep -q 'not found' /tmp/candidate-libraries.txt
ENV PATH="/opt/malm/candidate-bin:$PATH"
${mcpReadinessRecipe}`;
};
