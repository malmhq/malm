# Organization lifecycle and secrets

Product admission requires an active organization. Organization status persists until a trusted operator changes it. The API does not poll any identity provider for organization status.

Run `src/auth/lifecycle/main.ts` with an explicit `ORGANIZATION_ACTION` (`suspend` or `resume`), `ORG_ID` and `POLICY_DATABASE_URL` for the restricted `malm_operator` role. Keep policy credentials off customer API and worker processes.

- `suspend` sets the organization `status` to `suspended`.
- `resume` restores `status` to `active`.
- Both require the organization's id as `ORG_ID`. The API uses the persisted organization status for admission.

Customers manage secrets with `malm secrets list`, `add`, `replace` and `delete`. A secret holds one value; `add` and `replace` read it from the local environment with `--from-env NAME` or from an approved stdin pipe, never from an argument. Browser sign-in requires an organization owner or admin for writes. An organization API key can also write. The API encrypts those values in the secret store: writes enter the organization's tenant transaction, carry a revision check and retire the previous version. Store-backed pins read the exact pinned revision from the encrypted secret store using the protected `SECRET_KEYS_FILE`.

Publishing reads no secrets; it relies on the redaction done at capture. A credential already passed into a running test process needs explicit provider revocation; database rotation cannot erase that process's memory.
