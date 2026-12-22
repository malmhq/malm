// Bookworm matches the runtime's libc; toolchains stay out of final images. Docker Hub's
// anonymous limit is shared by CRACI runs, so bases come from the mirror.
export const buildToolchains = {
  go: 'mirror.gcr.io/library/golang:1.27-bookworm',
  rust: 'mirror.gcr.io/library/rust:1.85.1-bookworm',
} as const;
