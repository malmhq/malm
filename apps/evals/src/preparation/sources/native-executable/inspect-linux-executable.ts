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
    throw new Error(
      'Expected a raw 64-bit Linux ELF executable. Supply the extracted Linux binary, not a ZIP/tar archive, script, macOS executable or Windows .exe.',
    );
  }
  const expectedMachine = platform === 'linux/arm64' ? 183 : 62;
  if (bytes.readUInt16LE(18) !== expectedMachine) {
    throw new Error(
      `Executable architecture does not match ${platform}. Download or build the Linux binary for this architecture, then retry setup.`,
    );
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
    throw new Error(
      'The ELF program header is truncated or invalid. Supply a complete executable.',
    );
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
    throw new Error('The ELF loader path is truncated or invalid. Supply a complete executable.');
  }
  return bytes.subarray(offset, offset + length - 1).toString('utf8');
};

const assertSupportedLoader = (interpreter: string, platform: Platform) => {
  const supportedLoader =
    platform === 'linux/arm64' ? '/lib/ld-linux-aarch64.so.1' : '/lib64/ld-linux-x86-64.so.2';
  if (interpreter !== supportedLoader) {
    throw new Error(
      `This executable requires loader ${JSON.stringify(interpreter)}. The evaluation runtime supports ${supportedLoader}. Supply a glibc-compatible or statically linked Linux binary; custom loaders such as dynamic musl are not supported yet.`,
    );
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
