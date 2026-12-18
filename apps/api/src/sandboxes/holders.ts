import {
  credentialAcceptsValue,
  credentialProblem,
  readSandboxSecretText,
  type SandboxProfile,
} from '@malm/contracts';

/** The one variable a plain value holds: a single-credential provider's, if the value has its shape. */
const plainVariable = (profile: SandboxProfile, plain: string | undefined): string[] => {
  const [only, ...more] = profile.credentials;
  const holds =
    plain && only && more.length === 0 && credentialAcceptsValue(profile.name, only, plain);
  return holds ? [only.name] : [];
};

/** The variable names a stored sandbox secret holds. */
const heldVariables = (profile: SandboxProfile, text: string | undefined): string[] => {
  const stored = readSandboxSecretText(text ?? '');
  return stored && 'variables' in stored
    ? Object.keys(stored.variables)
    : plainVariable(profile, stored?.plain);
};

/** The credential variables of `profile` that the stored secret text lacks. */
export const missingVariables = (profile: SandboxProfile, text: string | undefined) => {
  const held = heldVariables(profile, text);
  return profile.credentials.filter(({ name }) => !held.includes(name)).map(({ name }) => name);
};

/** The problems with the variables a stored JSON secret holds, one line each; never a value. */
export const invalidVariables = (profile: SandboxProfile, text: string | undefined) => {
  const stored = readSandboxSecretText(text ?? '');
  const variables = stored && 'variables' in stored ? stored.variables : {};
  return profile.credentials.flatMap((credential) =>
    credential.name in variables
      ? (credentialProblem(profile.name, credential, variables[credential.name]) ?? [])
      : [],
  );
};

/**
 * The stored secret a provider would use. The selected secret wins, so the answer matches what a
 * trial would use. A provider that names no credentials takes no secret. A stored secret does not
 * record its provider, so a plain value without a key shape belongs only to the selected provider.
 */
export const secretHolders = (
  profile: SandboxProfile,
  candidates: { name: string; text: string | undefined }[],
  selection: { provider: string; secret: string | null },
) => {
  const isSelected = (name: string) =>
    selection.provider === profile.name && name === selection.secret;
  const unclaimedPlain = (text: string | undefined) => {
    const stored = readSandboxSecretText(text ?? '');
    return stored !== null && !('variables' in stored) && !profile.credentials[0]?.shape;
  };
  return profile.credentials.length === 0
    ? []
    : candidates
        .filter(
          ({ name, text }) =>
            missingVariables(profile, text).length === 0 &&
            invalidVariables(profile, text).length === 0 &&
            (isSelected(name) || !unclaimedPlain(text)),
        )
        .sort((a, b) => Number(isSelected(b.name)) - Number(isSelected(a.name)));
};

export const secretHolder = (...args: Parameters<typeof secretHolders>) =>
  secretHolders(...args)[0];
