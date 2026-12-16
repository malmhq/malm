import { EvaluationError } from '../../../execution/errors.ts';
import { sourceErrors } from '../../source-errors.ts';
type Platform = 'linux/arm64' | 'linux/amd64';

const hasElfIdentity = (bytes: Buffer) =>
  bytes.length >= 64 &&
  bytes.subarray(0, 4).toString('hex') === '7f454c46' &&
  bytes[4] === 2 &&
  bytes[5] === 1 &&
  bytes[6] === 1 &&
  [0, 3].includes(bytes.readUInt8(7));

const hasElfHeader = (bytes: Buffer) =>
  hasElfIdentity(bytes) &&
  bytes.readUInt32LE(20) === 1 &&
  bytes.readUInt16LE(52) === 64 &&
  [2, 3].includes(bytes.readUInt16LE(16));

const assertPlatformExecutable = (bytes: Buffer, platform: Platform) => {
  if (!hasElfHeader(bytes)) {
    throw new EvaluationError(sourceErrors.notElf());
  }
  const expectedMachine = platform === 'linux/arm64' ? 183 : 62;
  if (bytes.readUInt16LE(18) !== expectedMachine) {
    throw new EvaluationError(sourceErrors.elfArchitecture(platform));
  }
};

const programHeaders = (bytes: Buffer) => {
  const tableOffset = Number(bytes.readBigUInt64LE(32));
  const entrySize = bytes.readUInt16LE(54);
  const entryCount = bytes.readUInt16LE(56);
  if (
    !Number.isSafeInteger(tableOffset) ||
    (entryCount > 0 && entrySize < 56) ||
    tableOffset + entrySize * entryCount > bytes.length
  ) {
    throw new EvaluationError(sourceErrors.elfHeaderInvalid());
  }
  return { tableOffset, entrySize, entryCount };
};

const readInterpreter = (bytes: Buffer, entry: number) => {
  const offset = Number(bytes.readBigUInt64LE(entry + 8));
  const length = Number(bytes.readBigUInt64LE(entry + 32));
  if (
    !Number.isSafeInteger(offset) ||
    !Number.isSafeInteger(length) ||
    length < 2 ||
    offset + length > bytes.length ||
    bytes[offset + length - 1] !== 0
  ) {
    throw new EvaluationError(sourceErrors.elfLoaderInvalid());
  }
  return bytes.subarray(offset, offset + length - 1).toString('utf8');
};

const assertSupportedLoader = (interpreter: string, platform: Platform) => {
  const supportedLoader =
    platform === 'linux/arm64' ? '/lib/ld-linux-aarch64.so.1' : '/lib64/ld-linux-x86-64.so.2';
  if (interpreter !== supportedLoader) {
    throw new EvaluationError(sourceErrors.elfLoaderUnsupported(interpreter, supportedLoader));
  }
};

/**
 * A native candidate is already compiled machine code, not an npm/Python package.
 * Read its ELF header without executing it on the user's computer. Our runtime
 * supports 64-bit little-endian Linux ARM64/AMD64, not macOS, Windows or scripts.
 */
export const inspectLinuxExecutable = (
  bytes: Buffer,
  platform: Platform,
): { interpreter?: string } => {
  assertPlatformExecutable(bytes, platform);
  // PT_INTERP names the dynamic loader required by this binary. A static binary
  // has no interpreter; dynamic binaries must also pass a loader check in Docker.
  const { tableOffset, entrySize, entryCount } = programHeaders(bytes);
  for (let index = 0; index < entryCount; index += 1) {
    const entry = tableOffset + index * entrySize;
    if (bytes.readUInt32LE(entry) !== 3) {
      continue;
    }
    const interpreter = readInterpreter(bytes, entry);
    assertSupportedLoader(interpreter, platform);
    return { interpreter };
  }
  return {};
};
