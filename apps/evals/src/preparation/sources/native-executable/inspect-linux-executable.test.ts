import { expect, test } from 'vitest';
import { inspectLinuxExecutable } from './inspect-linux-executable.ts';

const elf = (machine: number, interpreter?: string) => {
  const path = interpreter ? Buffer.from(`${interpreter}\0`) : Buffer.alloc(0);
  const entries = interpreter ? 1 : 0;
  const bytes = Buffer.alloc(64 + 56 * entries + path.length);
  bytes.set([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0]);
  bytes.writeUInt16LE(2, 16);
  bytes.writeUInt16LE(machine, 18);
  bytes.writeUInt32LE(1, 20);
  bytes.writeBigUInt64LE(64n, 32);
  bytes.writeUInt16LE(64, 52);
  bytes.writeUInt16LE(56, 54);
  bytes.writeUInt16LE(entries, 56);
  if (interpreter) {
    bytes.writeUInt32LE(3, 64);
    bytes.writeBigUInt64LE(BigInt(120), 72);
    bytes.writeBigUInt64LE(BigInt(path.length), 96);
    path.copy(bytes, 120);
  }
  return bytes;
};

test('a static executable for the platform has no interpreter', () => {
  expect(inspectLinuxExecutable(elf(183), 'linux/arm64')).toStrictEqual({});
});

test('a dynamic executable reports its supported loader', () => {
  expect(
    inspectLinuxExecutable(elf(62, '/lib64/ld-linux-x86-64.so.2'), 'linux/amd64'),
  ).toStrictEqual({ interpreter: '/lib64/ld-linux-x86-64.so.2' });
});

test('rejects the wrong architecture, a custom loader and a non-ELF file', () => {
  expect(() => inspectLinuxExecutable(elf(62), 'linux/arm64')).toThrow(
    'Executable architecture does not match linux/arm64.',
  );
  expect(() => inspectLinuxExecutable(elf(62, '/lib/ld-musl-x86_64.so.1'), 'linux/amd64')).toThrow(
    'requires loader "/lib/ld-musl-x86_64.so.1"',
  );
  expect(() => inspectLinuxExecutable(Buffer.alloc(100), 'linux/amd64')).toThrow(
    'Expected a raw 64-bit Linux ELF executable.',
  );
  expect(() =>
    inspectLinuxExecutable(elf(62, '/lib64/ld-linux-x86-64.so.2').subarray(0, 130), 'linux/amd64'),
  ).toThrow('truncated or invalid');
});
