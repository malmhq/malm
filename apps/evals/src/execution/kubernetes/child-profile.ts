/** Environment a sealed child must never receive: controller, database, storage, cloud and connection secrets. */
export const secretEnvironment =
  /^CONTROLLER_|DATABASE|S3_|HCLOUD|KUBECONFIG|LINEAR_|CONNECTION_KEYS_FILE/u;

/** A controller-local child runs in the controller's container, so it proves a credential-free environment. */
export const isCredentialFreeLocal = (names: readonly string[]) =>
  !names.some((name) => secretEnvironment.test(name));
