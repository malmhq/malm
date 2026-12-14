// Debian Bookworm matches the shared runtime's libc; toolchains stay out of final images.
// Docker Hub's anonymous limit is shared by every CRACI run, so every base comes from the mirror.
export const buildToolchains = {
  go: 'mirror.gcr.io/library/golang:1.27-bookworm',
  rust: 'mirror.gcr.io/library/rust:1.85.1-bookworm',
} as const;
