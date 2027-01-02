type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

export interface paths {
    "/v1/public/auth-options": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Read which sign-in methods and web app pages this server offers. */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["authOptions"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/me": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Read the caller identity. */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["accountIdentity"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/secrets": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List secrets. */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["secretList"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        /** Create a secret. */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["secretCreateInput"];
                };
            };
            responses: {
                /** @description Default Response */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["secretMetadata"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/secrets/{secretId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Read a secret. */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                    secretId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["secretMetadata"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        /** Replace a secret. */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                    secretId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["secretReplaceInput"];
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["secretMetadata"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        post?: never;
        /** Disable a secret. */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                    secretId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["secretChangeInput"];
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["secretMetadata"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/ai-providers": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List AI providers. */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["aiProviderList"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/ai-providers/{providerId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** Disconnect an AI provider, disabling its plan login and API key. */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                    providerId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["aiProvider"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/plan-sign-ins": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Start a plan sign-in. */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["planSignInStartInput"];
                };
            };
            responses: {
                /** @description Default Response */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["planSignIn"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/plan-sign-ins/{signInId}/check": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Check a plan sign-in, and save it once the provider has approved it. */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                    signInId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["planSignInStatus"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/secrets/{secretId}/oauth/authorize": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Start the OAuth authorization of a secret. */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                    secretId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["secretOAuthStartInput"];
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["secretOAuthStartReceipt"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/secrets/{secretId}/oauth/poll": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Poll the OAuth authorization of a secret. */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                    secretId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["secretOAuthStartInput"];
                };
            };
            responses: {
                /** @description Success. */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": unknown;
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/sandbox": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Read the sandbox settings. */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["sandboxSettings"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        /** Select the sandbox provider. */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["sandboxSelectInput"];
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["sandboxSettings"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/api-keys": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List organization API keys. */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiKeyList"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        /** Create an organization API key. */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["apiKeyCreateInput"];
                };
            };
            responses: {
                /** @description Default Response */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiKeyCreated"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/api-keys/{keyId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** Revoke an organization API key. */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                    keyId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/public/oauth-client": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Read the public OAuth client metadata document. */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Success. */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": unknown;
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/secrets/{secretId}/oauth/consent": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Send the admin who started a secret authorization to the provider. */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                    secretId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Success. */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": unknown;
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/secrets/oauth/callback": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Receive the browser redirect that finishes a secret OAuth authorization. */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Success. */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": unknown;
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Read the organization. */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["organization"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/evaluations": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List evaluations. */
        get: {
            parameters: {
                query?: {
                    q?: string;
                    limit?: number;
                    cursor?: string;
                };
                header?: never;
                path: {
                    orgId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["evaluationList"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        /** Create an evaluation. */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["evaluationWriteInput"];
                };
            };
            responses: {
                /** @description Default Response */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["evaluation"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/evaluations/{evaluationId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Read an evaluation. */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                    evaluationId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["evaluation"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        /** Update an evaluation. */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                    evaluationId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["evaluationUpdateInput"];
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["evaluation"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/executions/{executionId}/trials/{trialId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Read a trial. */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                    executionId: string;
                    trialId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["executionTrialSummary"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/executions/{executionId}/trials": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List trials. */
        get: {
            parameters: {
                query?: {
                    limit?: number;
                    cursor?: string;
                };
                header?: never;
                path: {
                    orgId: string;
                    executionId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["executionTrialPage"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/executions/{executionId}/trials/{trialId}/attempts/{attempt}/grades": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List grades of an attempt. */
        get: {
            parameters: {
                query?: {
                    limit?: number;
                    cursor?: number;
                };
                header?: never;
                path: {
                    orgId: string;
                    executionId: string;
                    trialId: string;
                    attempt: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["trialGradeHistory"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/executions/{executionId}/trials/{trialId}/attempts/{attempt}/grades/{gradeId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Read a grade. */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                    executionId: string;
                    trialId: string;
                    attempt: string;
                    gradeId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["trialGradeSummary"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/executions/{executionId}/trials/{trialId}/attempts": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List attempts of a trial. */
        get: {
            parameters: {
                query?: {
                    limit?: number;
                    cursor?: number;
                };
                header?: never;
                path: {
                    orgId: string;
                    executionId: string;
                    trialId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["trialAttemptHistory"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/executions/{executionId}/trials/{trialId}/attempts/{attempt}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Read an attempt. */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                    executionId: string;
                    trialId: string;
                    attempt: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["trialAttemptSummary"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/logo": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Read the organization logo. */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Success. */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": unknown;
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        /** Upload the organization logo: PNG or SVG, up to 2 MB. */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/evaluations/{evaluationId}/inputs": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Read the current sealed inputs of an evaluation. */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                    evaluationId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["inputReference"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/evaluations/{evaluationId}/uploads": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Plan an input upload. */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                    evaluationId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["inputPlanRequestInput"];
                };
            };
            responses: {
                /** @description Default Response */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["inputUploadPlan"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/uploads/{uploadId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Read an input upload plan. */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                    uploadId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["inputUploadPlan"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/uploads/{uploadId}/files/{index}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** Upload one input file as raw bytes. */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                    uploadId: string;
                    index: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Success. */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": unknown;
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/uploads/{uploadId}/complete": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Seal an input upload. */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                    uploadId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["inputReference"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/evaluations/{evaluationId}/inputs/files/{index}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Download one input file. */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                    evaluationId: string;
                    index: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Success. */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": unknown;
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/executions/{executionId}/trials/{trialId}/attempts/{attempt}/grades/{gradeId}/checkpoint": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Read the grade checkpoint. */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                    executionId: string;
                    trialId: string;
                    attempt: string;
                    gradeId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Success. */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": unknown;
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/executions/{executionId}/trials/{trialId}/attempts/{attempt}/grades/{gradeId}/artifacts/{index}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Download one grade artifact. */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                    executionId: string;
                    trialId: string;
                    attempt: string;
                    gradeId: string;
                    index: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Success. */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": unknown;
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/executions/{executionId}/checkpoint": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Read the result checkpoint. */
        get: {
            parameters: {
                query?: {
                    baseline?: string;
                };
                header?: never;
                path: {
                    orgId: string;
                    executionId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Success. */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": unknown;
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/executions/{executionId}/artifacts/{index}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Download one result artifact. */
        get: {
            parameters: {
                query?: {
                    baseline?: string;
                };
                header?: never;
                path: {
                    orgId: string;
                    executionId: string;
                    index: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Success. */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": unknown;
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/executions/{executionId}/trials/{trialId}/attempts/{attempt}/checkpoint": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Read the attempt checkpoint. */
        get: {
            parameters: {
                query?: {
                    baseline?: string;
                };
                header?: never;
                path: {
                    orgId: string;
                    executionId: string;
                    trialId: string;
                    attempt: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Success. */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": unknown;
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/executions/{executionId}/trials/{trialId}/attempts/{attempt}/artifacts/{index}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Download one attempt artifact. */
        get: {
            parameters: {
                query?: {
                    baseline?: string;
                };
                header?: never;
                path: {
                    orgId: string;
                    executionId: string;
                    trialId: string;
                    attempt: string;
                    index: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Success. */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": unknown;
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/executions/{executionId}/report": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Read the report pointer. */
        get: {
            parameters: {
                query?: {
                    baseline?: string;
                };
                header?: never;
                path: {
                    orgId: string;
                    executionId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Success. */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": unknown;
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/executions/{executionId}/report/files/{wildcard}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Download one report file. */
        get: {
            parameters: {
                query?: {
                    baseline?: string;
                };
                header?: never;
                path: {
                    orgId: string;
                    executionId: string;
                    wildcard: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Success. */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": unknown;
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/executions/{executionId}/result-pages": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Read one page of results. */
        get: {
            parameters: {
                query?: {
                    baseline?: string;
                    cursor?: string;
                };
                header?: never;
                path: {
                    orgId: string;
                    executionId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["controllerResultPageResponse"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/executions/{executionId}/visibility": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** Make an execution public or private. */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                    executionId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["executionVisibilityRequestInput"];
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["executionVisibilityResponse"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/evaluations/{evaluationId}/executions/{executionId}/reports/{revision}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Open the report in a browser session. */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                    evaluationId: string;
                    executionId: string;
                    revision: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Success. */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": unknown;
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/evaluations/{evaluationId}/executions/{executionId}/analyses/{analysisId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Open the analysis in a browser session. */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                    evaluationId: string;
                    executionId: string;
                    analysisId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Success. */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": unknown;
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/executions/{executionId}/results": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Read the run's results. A member of the organization reads the stored file; anyone else reads the public copy. `format=json` sends them as a file to save; `format=pdf` sends a PDF report, to members only. */
        get: {
            parameters: {
                query?: {
                    format?: "json" | "pdf";
                };
                header?: never;
                path: {
                    orgId: string;
                    executionId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["executionResultsResponse"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/executions/{executionId}/traces/{trialId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Read one trial's trace. A member of the organization reads the stored file; anyone else reads the public copy. */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                    executionId: string;
                    trialId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["executionTraceResponse"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/analyses/{analysisId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Read an analysis.
         * @description With the `malm-analysis-view: 1` header the body also carries `view_url`.
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                    analysisId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["analysisStatus"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/analyses/{analysisId}/checkpoint": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Read the analysis checkpoint. */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                    analysisId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["analysisCheckpoint"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/analyses/{analysisId}/artifacts/{index}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Download one analysis artifact. */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                    analysisId: string;
                    index: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Success. */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": unknown;
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/models": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List the model names each host serves. */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["servedModels"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/evaluations/{evaluationId}/executions/preview": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Preview an execution. */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                    evaluationId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["executionSelectionInput"];
                };
            };
            responses: {
                /** @description Success. */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": unknown;
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/executions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List executions. */
        get: {
            parameters: {
                query?: {
                    limit?: number;
                    cursor?: string;
                    evaluation_id?: string;
                    status?: "queued" | "preparing" | "running" | "finalizing" | "completed" | "failed" | "stopping" | "cancelled" | "unknown";
                    agent?: string;
                    scenario?: string;
                    created_after?: string;
                    created_before?: string;
                    passRate?: string;
                };
                header?: never;
                path: {
                    orgId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["executionList"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        /** Submit an execution. */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["executionSubmissionInput"];
                };
            };
            responses: {
                /** @description Default Response */
                202: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["execution"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/usage": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Read the organization's usage this month. */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["usage"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/evaluations/{evaluationId}/trend": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Read the trend of an evaluation's latest runs. */
        get: {
            parameters: {
                query?: {
                    limit?: number;
                    execution_id?: string;
                    base_branch?: string;
                };
                header?: never;
                path: {
                    orgId: string;
                    evaluationId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["executionTrend"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/executions/{executionId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Read an execution. */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                    executionId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["execution"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/executions/{executionId}/cancel": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Cancel an execution. */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                    executionId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["execution"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/executions/{executionId}/grade": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Grade a saved execution again.
         * @description Returns 200 when the same request is replayed.
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                    executionId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["executionGradeRequestInput"];
                };
            };
            responses: {
                /** @description Default Response */
                202: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["execution"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/executions/{executionId}/rerun": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Rerun trials of a saved execution.
         * @description Returns 200 when the same request is replayed.
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                    executionId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["executionGradeRequestInput"];
                };
            };
            responses: {
                /** @description Default Response */
                202: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["execution"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/executions/{executionId}/render": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Render the report of a saved execution.
         * @description Returns 200 when the same request is replayed.
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                    executionId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["executionRenderRequestInput"];
                };
            };
            responses: {
                /** @description Default Response */
                202: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["execution"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{orgId}/executions/{executionId}/review": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Review a saved execution.
         * @description Returns 200 when the same request is replayed.
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    orgId: string;
                    executionId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["executionGradeRequestInput"];
                };
            };
            responses: {
                /** @description Default Response */
                202: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["execution"];
                    };
                };
                /** @description Default Response */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["apiErrorResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
}
export type webhooks = Record<string, never>;
export interface components {
    schemas: {
        authOptionsInput: {
            providers: ("google" | "github")[];
            emailCode: boolean;
            billing: boolean;
        };
        apiErrorResponseInput: {
            error: {
                code: string;
                message: string;
                retryable: boolean;
                request_id: string;
                hint: string;
                details?: {
                    [key: string]: components["schemas"]["shared_schema0"];
                };
            };
        };
        accountIdentityInput: {
            actor: {
                /** @enum {string} */
                kind: "api-key" | "user";
                id: string;
            };
            organization: {
                /** Format: uuid */
                id: string;
                /** @enum {string} */
                status: "active" | "suspended";
                name?: string;
            };
            /** Format: email */
            email?: string;
            username?: string;
            /** @enum {string} */
            role?: "org:admin" | "org:member";
            /** @enum {string} */
            member_role?: "owner" | "admin" | "member";
        };
        secretListInput: {
            items: components["schemas"]["secretMetadataInput"][];
            next_cursor: string | null;
        };
        secretMetadataInput: {
            destinations: string[];
            /** Format: uuid */
            id: string;
            /** Format: uuid */
            org_id: string;
            name: string;
            /** @enum {string} */
            use: "trial" | "model" | "sandbox" | "plan";
            auth: {
                /** @constant */
                type: "static";
            } | {
                /** @constant */
                type: "oauth2";
                /** Format: uri */
                issuer?: string;
                client_id?: string;
                /** @enum {string} */
                flow: "authorization_code" | "device_code" | "client_credentials";
                /** @default [] */
                scopes: string[];
                /** Format: uri */
                resource?: string;
                /**
                 * @default none
                 * @enum {string}
                 */
                client_auth: "none" | "client_secret_basic" | "client_secret_post";
            };
            revision: number;
            /** @enum {string} */
            status: "active" | "disabled";
            /** @enum {string} */
            check_status: "not_checked" | "authorized" | "reconnect_required" | "unavailable";
            checked_at: string | null;
            /** Format: date-time */
            updated_at: string;
            /** Format: date-time */
            expires_at?: string;
            plan_type?: string;
            /** Format: date-time */
            sign_in_required_since?: string;
        };
        secretCreateInput: {
            destinations: string[];
            /** Format: uuid */
            id?: string;
            name: string;
            /** @enum {string} */
            use: "trial" | "model" | "sandbox" | "plan";
            auth: {
                /** @constant */
                type: "static";
            } | {
                /** @constant */
                type: "oauth2";
                /** Format: uri */
                issuer?: string;
                client_id?: string;
                /** @enum {string} */
                flow: "authorization_code" | "device_code" | "client_credentials";
                /** @default [] */
                scopes: string[];
                /** Format: uri */
                resource?: string;
                /**
                 * @default none
                 * @enum {string}
                 */
                client_auth: "none" | "client_secret_basic" | "client_secret_post";
            };
            value?: string;
        };
        secretReplaceInput: {
            expected_revision: number;
            value?: string;
        };
        secretChangeInput: {
            expected_revision: number;
        };
        aiProviderListInput: {
            items: components["schemas"]["aiProviderInput"][];
            claude_sign_in: boolean;
        };
        aiProviderInput: {
            /** @enum {string} */
            id: "anthropic" | "openai" | "deepseek" | "opencode-go";
            /** @constant */
            state: "disconnected";
        } | {
            /** @enum {string} */
            id: "anthropic" | "openai" | "deepseek" | "opencode-go";
            /** @enum {string} */
            state: "connected" | "expired";
            /** @enum {string} */
            method: "plan" | "key";
            /** Format: date-time */
            connected_at: string;
            /** Format: date-time */
            expires_at?: string;
            plan_type?: string;
            /** Format: date-time */
            sign_in_required_since?: string;
        };
        planSignInStartInput: {
            /** @enum {string} */
            plan: "opencode-go-plan" | "chatgpt-plan" | "claude-plan";
        };
        planSignInInput: {
            /** Format: uuid */
            id: string;
            user_code: string;
            /** Format: uri */
            verification_uri: string;
            /** Format: date-time */
            expires_at: string;
            interval_seconds: number;
        };
        planSignInStatusInput: {
            /** @enum {string} */
            plan: "opencode-go-plan" | "chatgpt-plan" | "claude-plan";
            /** @enum {string} */
            status: "pending" | "approved" | "denied" | "expired";
            interval_seconds: number;
        };
        secretOAuthStartInput: {
            expected_revision: number;
        };
        secretOAuthStartReceiptInput: {
            /** @enum {string} */
            status: "pending" | "authorized";
            authorization_url?: string;
            /** Format: uri */
            verification_uri?: string;
            user_code?: string;
            /** Format: date-time */
            expires_at?: string;
            interval_seconds?: number;
        };
        sandboxSettingsInput: {
            selection: {
                provider: string;
                secret: string | null;
            };
            providers: {
                /** @enum {string} */
                name: "docker" | "e2b" | "slashinfra" | "modal";
                credentials: {
                    name: string;
                    description: string;
                    createAt: string;
                    shape: string | null;
                    required: boolean;
                }[];
                options: {
                    secretNameMax: number;
                };
                keepsKeyOut: boolean;
                capsLifetime: boolean;
                canFindAndDelete: boolean;
                runLive: string | null;
                ready: boolean;
                secret: string | null;
                blocker: ("secret_missing" | "variables_missing" | "server_key_unavailable") | null;
            }[];
            rejected: boolean;
        };
        sandboxSelectInput: {
            provider: string;
            secret?: string;
        };
        apiKeyCreateInput: {
            name: string;
            expires_in_days?: number | null;
        };
        apiKeyCreatedInput: {
            id: string;
            name: string;
            start: string;
            key: string;
            /** Format: date-time */
            created_at: string;
            expires_at: string | null;
        };
        apiKeyListInput: {
            items: {
                id: string;
                name: string;
                start: string;
                /** Format: date-time */
                created_at: string;
                expires_at: string | null;
                last_used_at: string | null;
                created_by: string | null;
            }[];
            next_cursor: string | null;
        };
        organizationInput: {
            /** Format: uuid */
            id: string;
            /** @enum {string} */
            status: "active" | "suspended";
        };
        evaluationWriteInput: {
            /** @description Human-readable evaluation name. */
            name?: string;
            config: {
                /** @description Human-readable evaluation name. */
                name: string;
                /** @description Assigned by Malm at setup and recorded in .malm/eval.lock.json beside eval.json. Leave it out of eval.json. */
                evaluation_id?: string;
                /** @description The product and company being evaluated. Shown in result artifacts. */
                company: {
                    /** @description Stable company identity across its products and evaluations. Example: acme. */
                    id: string;
                    /** @description Official company name, not an evaluation title. Example: Acme, Inc. */
                    name: string;
                    /**
                     * Format: uri
                     * @description Optional public company logo URL. Never include credentials or private URLs.
                     */
                    logo_url?: string;
                    product: {
                        /** @description Stable identity of the real product across evaluations and interfaces. Reuse an existing product ID; do not substitute an evaluation ID or append a version/interface suffix. Example: acme. */
                        id: string;
                        /** @description Official product name only, not the evaluation title, interface or version. Example: Acme Search, not Acme seven research workflows or Acme CLI. */
                        name: string;
                    };
                };
                source?: {
                    /** @constant */
                    kind: "npm";
                    /** @description Published npm package name that provides the interface executable. */
                    package: string;
                    /** @description Exact published npm version, not a tag or range. */
                    version: string;
                } | {
                    /** @constant */
                    kind: "pypi";
                    /** @description Package name on PyPI that provides the interface executable. */
                    package: string;
                    /** @description Exact published Python version, not a range or URL. */
                    version: string;
                } | {
                    /** @constant */
                    kind: "local";
                    /** @description Path relative to eval.json. For a CLI, a raw 64-bit Linux ELF executable for the sandbox platform; scripts, archives and macOS binaries are rejected. For a plugin, the plugin folder; setup uploads its files. */
                    path: string;
                } | {
                    /** @constant */
                    kind: "package";
                    /** @description Path relative to eval.json of a packed npm package (.tgz) or Python wheel (.whl). CLI and stdio MCP only. */
                    path: string;
                    /** @description Version the package was packed with, recorded as the version under test. */
                    version: string;
                } | {
                    /** @constant */
                    kind: "download";
                    /**
                     * Format: uri
                     * @description HTTPS URL of the executable to download.
                     */
                    url: string;
                    /** @description SHA-256 checksum of the downloaded file. Preparation fails on a mismatch. */
                    sha256: string;
                } | {
                    /** @constant */
                    kind: "git-repository";
                    /**
                     * Format: uri
                     * @description Public HTTPS Git clone URL. Private repositories are not supported.
                     */
                    url: string;
                    /** @description Full 40-character commit ID. Branches and tags are refused. */
                    revision: string;
                    /** @description Folder inside the repository. Defaults to the repository root. */
                    directory?: string;
                    /** @description Files and directories under directory to use. A plugin defaults to the whole directory. */
                    include?: string[];
                } | {
                    /** @constant */
                    kind: "marketplace";
                    /** @description The marketplace that lists the plugin. Claude Code marketplaces are supported. */
                    marketplace: {
                        /** @constant */
                        kind: "claude";
                        /**
                         * Format: uri
                         * @description Public HTTPS Git clone URL of a repository with .claude-plugin/marketplace.json.
                         */
                        url: string;
                        /** @description Full 40-character commit ID of the marketplace. Branches and tags are refused. */
                        revision: string;
                    };
                    /** @description Plugin name as the marketplace lists it. */
                    plugin: string;
                    /** @description Exact plugin version the marketplace lists. Preparation fails on a mismatch. */
                    version: string;
                };
                /** @description Shell commands, or {"script": "setup/x.sh"} files beside eval.json, that install or configure the interface inside every trial sandbox, after Malm installs source and before the agent starts. Run as root with the trial secrets; a non-zero exit stops that trial as a setup failure. A script file runs with bash from a root-only copy of the uploaded inputs, so it can read the files beside it. Never put secret values here. Each command is at most 4096 characters. */
                setup?: (string | {
                    /** @description Path relative to eval.json of a Bash script. Setup uploads it by itself. */
                    script: string;
                })[];
                /** @description What every trial sandbox must offer besides the interface. docker: true installs Docker and starts its daemon before setup, and lets the agent run docker and docker compose without sudo, which gives the agent root inside the sandbox. E2B and SlashInfra sandboxes only. Off by default. */
                environment?: {
                    docker?: boolean;
                };
                interface: {
                    /** @constant */
                    kind: "cli";
                    command: string;
                    /** @description Arguments for an offline, read-only readiness command, such as ["--version"]. Runs as the trial user during preparation, without credentials; on local Docker also without network access. Omit only when the CLI has no supported offline probe. */
                    readiness_args?: string[];
                } | {
                    /** @constant */
                    kind: "mcp-stdio";
                    /** @description Server name the agent uses; MCP calls are attributed to it. */
                    server_name: string;
                    /** @description Executable that starts the local server process. */
                    command: string;
                    /** @description Arguments passed to the server command. */
                    args?: string[];
                } | {
                    /** @constant */
                    kind: "mcp-http";
                    /** @description Server name the agent uses; MCP calls are attributed to it. */
                    server_name: string;
                    /**
                     * Format: uri
                     * @description HTTPS endpoint of the remote MCP server.
                     */
                    url: string;
                    /** @description Optional header authentication for the remote server. */
                    auth?: {
                        /** @description HTTP header that carries the credential, usually Authorization. */
                        header: string;
                        /** @description Environment variable holding the API key. Reference it from env; never store the value here. */
                        key_env: string;
                        /** @description Optional value prepended to the credential, such as "Bearer ". */
                        prefix?: string;
                    };
                } | {
                    /** @constant */
                    kind: "plugin";
                    /**
                     * @description Plugin package format. When omitted, Malm detects it from the package files; set it if detection is ambiguous.
                     * @enum {string}
                     */
                    format?: "claude" | "codex" | "opencode" | "agent-plugins";
                    /** @description OpenCode module entry relative to the plugin root, when the package has no main export. */
                    entry?: string;
                    /** @description Plugin CLI executables to record. Do not select coding-agent or runtime executables. */
                    commands?: string[];
                };
                /** @description Explicit customer-authorized connection check in the prepared sandbox before paid model calls; may call external APIs. Never include secret values. */
                connection_check?: {
                    command: string;
                    args?: string[];
                };
                /** @description Environment values for the evaluation. Use organization secret references for API keys; never store secret values here. Names that change how the sandbox runs are refused: those starting with `MALM_`, `DOCKER_`, `PYTHON`, `LD_`, `DYLD_`, `NPM_CONFIG_`, `PNPM_`, `NODE_`, `GIT_` or `SSL_CERT_`, and exactly `CURL_CA_BUNDLE`, `BASH_ENV`, `ENV`, `PATH`, `HOME`, `SHELL`, `CDPATH`, `ANTHROPIC_BASE_URL` or `OPENAI_BASE_URL`. */
                env?: {
                    [key: string]: {
                        /** @constant */
                        kind: "env";
                        from_env: string;
                    } | {
                        /** @description Name of an organization trial secret whose value this variable receives. Its owner saves it in their browser, on the page malm secrets connect <name> prints. */
                        secret: string;
                        /**
                         * Format: uuid
                         * @description Secret ID pinned by setup. Set together with revision.
                         */
                        id?: string;
                        /** @description Secret revision pinned by setup. Set together with id. */
                        revision?: number;
                    };
                };
                /** @description Who runs the trials, reviews them and analyzes the results. Each agent names its own credential in auth. */
                agents: {
                    /** @description The agents every scenario runs on. Each one is a separate set of trials. */
                    trials: ({
                        /** @constant */
                        harness: "claude";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /**
                         * @description Where the model is served: "anthropic", the default.
                         * @default anthropic
                         * @enum {string}
                         */
                        host: "anthropic";
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "claude-plan";
                        };
                    } | {
                        /** @constant */
                        harness: "codex";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /**
                         * @description Where the model is served: "openai", the default.
                         * @default openai
                         * @enum {string}
                         */
                        host: "openai";
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "chatgpt-plan";
                        };
                    } | {
                        /** @constant */
                        harness: "opencode";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "opencode-go-plan";
                        };
                        /**
                         * @description Where the model is served: "anthropic", "openai", "deepseek", "opencode-go". Leave it out to call the lab's own API, when the lab is one of these.
                         * @enum {string}
                         */
                        host?: "anthropic" | "openai" | "deepseek" | "opencode-go";
                    })[];
                    /** @description The agent, model and credential that review every trial. Leave it out to review each trial with its own agent, model and credential. */
                    reviewer?: {
                        /** @constant */
                        harness: "claude";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /**
                         * @description Where the model is served: "anthropic", the default.
                         * @default anthropic
                         * @enum {string}
                         */
                        host: "anthropic";
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "claude-plan";
                        };
                    } | {
                        /** @constant */
                        harness: "codex";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /**
                         * @description Where the model is served: "openai", the default.
                         * @default openai
                         * @enum {string}
                         */
                        host: "openai";
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "chatgpt-plan";
                        };
                    } | {
                        /** @constant */
                        harness: "opencode";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "opencode-go-plan";
                        };
                        /**
                         * @description Where the model is served: "anthropic", "openai", "deepseek", "opencode-go". Leave it out to call the lab's own API, when the lab is one of these.
                         * @enum {string}
                         */
                        host?: "anthropic" | "openai" | "deepseek" | "opencode-go";
                    };
                    /** @description The agent, model and credential that run the analysis. Leave it out to analyze with the chosen trial agent, model and credential. */
                    analyst?: {
                        /** @constant */
                        harness: "claude";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /**
                         * @description Where the model is served: "anthropic", the default.
                         * @default anthropic
                         * @enum {string}
                         */
                        host: "anthropic";
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "claude-plan";
                        };
                    } | {
                        /** @constant */
                        harness: "codex";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /**
                         * @description Where the model is served: "openai", the default.
                         * @default openai
                         * @enum {string}
                         */
                        host: "openai";
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "chatgpt-plan";
                        };
                    } | {
                        /** @constant */
                        harness: "opencode";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "opencode-go-plan";
                        };
                        /**
                         * @description Where the model is served: "anthropic", "openai", "deepseek", "opencode-go". Leave it out to call the lab's own API, when the lab is one of these.
                         * @enum {string}
                         */
                        host?: "anthropic" | "openai" | "deepseek" | "opencode-go";
                    };
                };
                /**
                 * @description Trial execution settings. repetitions and concurrency default to 1. Every sandbox has an open network; settings.network is rejected.
                 * @default {
                 *       "repetitions": 1,
                 *       "concurrency": 1
                 *     }
                 */
                settings: {
                    /**
                     * @description Times each scenario runs for every agent. Each repetition is a separate trial.
                     * @default 1
                     */
                    repetitions: number;
                    /**
                     * @description Maximum trials that may run at the same time. The server may apply a lower limit. Automatic reviews do not count: the server runs as many more at once per execution, at most 8.
                     * @default 1
                     */
                    concurrency: number;
                };
                scenarios: {
                    id: string;
                    prompt: string;
                    /** @description Post-task AI-reviewed expectations that contribute to scenario verdicts and execution pass rates. A separate reviewer reviews each one against a snapshot of the finished trial. */
                    expectations?: {
                        id: string;
                        text: string;
                    }[];
                    preparation?: {
                        /** @description Relative path to one folder beside eval.json; its contents are copied into the trial working directory before the task. setup.sh and .malm-preparation.sh are reserved at its root. */
                        directory?: string;
                        /** @description Relative path to a Bash script that runs in the trial working directory before the task starts. */
                        script?: string;
                    };
                    requirements?: ({
                        id: string;
                        description?: string;
                        /** @constant */
                        kind: "cli";
                        /** @description At least one observed invocation must match an alternative and satisfy every expectation. */
                        match: {
                            any_of: {
                                /** @description Observed command and leading arguments. */
                                prefix: string[];
                                /** @description Long options that must be present as their own word. The value is not checked, so `--coerce v2` matches `--coerce`. Short aliases such as `-r` never match. */
                                flags?: string[];
                                /** @description Long options that must carry the given value, as `--name value` or `--name=value`. The next word is read as the value. Short aliases such as `-r` never match. */
                                options?: {
                                    [key: string]: string;
                                };
                            }[];
                        };
                        expect: {
                            exit_code?: number;
                            output_contains?: string[];
                            output?: ({
                                /** @constant */
                                kind: "equals";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description Expected JSON value at this path. */
                                value: components["schemas"]["shared_schema1"];
                            } | {
                                /** @constant */
                                kind: "same-as";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description ID of an earlier CLI, MCP or tool requirement. */
                                requirement_id: string;
                                /**
                                 * @description Compare against call arguments or output.
                                 * @enum {string}
                                 */
                                from: "arguments" | "output";
                                /** @description Path into the referenced call argument or output. */
                                from_path: string[];
                            })[];
                        };
                    } | {
                        id: string;
                        description?: string;
                        /** @constant */
                        kind: "mcp";
                        /** @description At least one call matching the tool (or any listed alternative) and specified input fields must satisfy every expectation. */
                        match: {
                            server?: string;
                            tool: string | string[];
                            arguments?: ({
                                /** @constant */
                                kind: "equals";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description Expected JSON value at this path. */
                                value: components["schemas"]["shared_schema1"];
                            } | {
                                /** @constant */
                                kind: "same-as";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description ID of an earlier CLI, MCP or tool requirement. */
                                requirement_id: string;
                                /**
                                 * @description Compare against call arguments or output.
                                 * @enum {string}
                                 */
                                from: "arguments" | "output";
                                /** @description Path into the referenced call argument or output. */
                                from_path: string[];
                            })[];
                        };
                        expect: {
                            success?: boolean;
                            output_contains?: string[];
                            output?: ({
                                /** @constant */
                                kind: "equals";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description Expected JSON value at this path. */
                                value: components["schemas"]["shared_schema1"];
                            } | {
                                /** @constant */
                                kind: "same-as";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description ID of an earlier CLI, MCP or tool requirement. */
                                requirement_id: string;
                                /**
                                 * @description Compare against call arguments or output.
                                 * @enum {string}
                                 */
                                from: "arguments" | "output";
                                /** @description Path into the referenced call argument or output. */
                                from_path: string[];
                            })[];
                        };
                    } | {
                        id: string;
                        description?: string;
                        /** @constant */
                        kind: "tool";
                        match: {
                            tool: string | string[];
                            arguments?: ({
                                /** @constant */
                                kind: "equals";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description Expected JSON value at this path. */
                                value: components["schemas"]["shared_schema1"];
                            } | {
                                /** @constant */
                                kind: "same-as";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description ID of an earlier CLI, MCP or tool requirement. */
                                requirement_id: string;
                                /**
                                 * @description Compare against call arguments or output.
                                 * @enum {string}
                                 */
                                from: "arguments" | "output";
                                /** @description Path into the referenced call argument or output. */
                                from_path: string[];
                            })[];
                        };
                        expect: {
                            success?: boolean;
                            output_contains?: string[];
                            output?: ({
                                /** @constant */
                                kind: "equals";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description Expected JSON value at this path. */
                                value: components["schemas"]["shared_schema1"];
                            } | {
                                /** @constant */
                                kind: "same-as";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description ID of an earlier CLI, MCP or tool requirement. */
                                requirement_id: string;
                                /**
                                 * @description Compare against call arguments or output.
                                 * @enum {string}
                                 */
                                from: "arguments" | "output";
                                /** @description Path into the referenced call argument or output. */
                                from_path: string[];
                            })[];
                        };
                    } | {
                        id: string;
                        description?: string;
                        /** @constant */
                        kind: "file";
                        path: string;
                        expect: {
                            exists?: boolean;
                            nonempty?: boolean;
                            sha256?: string;
                        };
                    } | {
                        id: string;
                        description?: string;
                        /** @constant */
                        kind: "call-limit";
                        /** @description Maximum task-phase calls to the evaluated CLI, MCP or plugin interface. Help calls and retries count; unrelated shell commands and debrief actions do not. A trial with no interface calls fails as product not used. */
                        max_calls: number;
                    } | {
                        id: string;
                        description?: string;
                        /** @constant */
                        kind: "sequence";
                        /** @description Distinct CLI, MCP or tool requirement IDs in expected order. Passing calls must complete before the next starts; unrelated calls and retries are allowed. */
                        steps: string[];
                    })[];
                }[];
                /** @description Optional JSON Schema URL for editor validation. Authoring-only; the synchronized definition omits it. */
                $schema?: string;
            };
        };
        evaluationInput: {
            /** Format: uuid */
            id: string;
            /** Format: uuid */
            org_id: string;
            name: string;
            config: {
                /** @description Human-readable evaluation name. */
                name: string;
                /** @description Assigned by Malm at setup and recorded in .malm/eval.lock.json beside eval.json. Leave it out of eval.json. */
                evaluation_id: string;
                /** @description The product and company being evaluated. Shown in result artifacts. */
                company: {
                    /** @description Stable company identity across its products and evaluations. Example: acme. */
                    id: string;
                    /** @description Official company name, not an evaluation title. Example: Acme, Inc. */
                    name: string;
                    /**
                     * Format: uri
                     * @description Optional public company logo URL. Never include credentials or private URLs.
                     */
                    logo_url?: string;
                    product: {
                        /** @description Stable identity of the real product across evaluations and interfaces. Reuse an existing product ID; do not substitute an evaluation ID or append a version/interface suffix. Example: acme. */
                        id: string;
                        /** @description Official product name only, not the evaluation title, interface or version. Example: Acme Search, not Acme seven research workflows or Acme CLI. */
                        name: string;
                    };
                };
                source?: {
                    /** @constant */
                    kind: "npm";
                    /** @description Published npm package name that provides the interface executable. */
                    package: string;
                    /** @description Exact published npm version, not a tag or range. */
                    version: string;
                } | {
                    /** @constant */
                    kind: "pypi";
                    /** @description Package name on PyPI that provides the interface executable. */
                    package: string;
                    /** @description Exact published Python version, not a range or URL. */
                    version: string;
                } | {
                    /** @constant */
                    kind: "go";
                    /** @description Go module that owns the command package. */
                    module: string;
                    /** @description Go command package to install; it must be the module or belong to it. */
                    package: string;
                    /** @description Exact Go module version, such as v1.2.3 or a full pseudo-version. */
                    version: string;
                } | {
                    /** @constant */
                    kind: "cargo";
                    /** @description Package name published on crates.io. */
                    package: string;
                    /** @description Exact published crate version. */
                    version: string;
                } | {
                    /** @constant */
                    kind: "local";
                    /** @description Path relative to eval.json. For a CLI, a raw 64-bit Linux ELF executable for the sandbox platform; scripts, archives and macOS binaries are rejected. For a plugin, the plugin folder; setup uploads its files. */
                    path: string;
                } | {
                    /** @constant */
                    kind: "package";
                    /** @description Path relative to eval.json of a packed npm package (.tgz) or Python wheel (.whl). CLI and stdio MCP only. */
                    path: string;
                    /** @description Version the package was packed with, recorded as the version under test. */
                    version: string;
                } | {
                    /** @constant */
                    kind: "download";
                    /**
                     * Format: uri
                     * @description HTTPS URL of the executable to download.
                     */
                    url: string;
                    /** @description SHA-256 checksum of the downloaded file. Preparation fails on a mismatch. */
                    sha256: string;
                } | {
                    /** @constant */
                    kind: "git-repository";
                    /**
                     * Format: uri
                     * @description Public HTTPS Git clone URL. Private repositories are not supported.
                     */
                    url: string;
                    /** @description Full 40-character commit ID. Branches and tags are refused. */
                    revision: string;
                    /** @description Folder inside the repository. Defaults to the repository root. */
                    directory?: string;
                    /** @description Files and directories under directory to use. A plugin defaults to the whole directory. */
                    include?: string[];
                    build?: {
                        /** @constant */
                        kind: "node";
                        /** @enum {string} */
                        package_manager: "npm" | "pnpm";
                        script?: string;
                    } | {
                        /** @constant */
                        kind: "python";
                        executable: string;
                    } | {
                        /** @constant */
                        kind: "go";
                        commands: {
                            command: string;
                            args: string[];
                        }[];
                        output: string;
                        executable: string;
                    } | {
                        /** @constant */
                        kind: "rust";
                        commands: {
                            command: string;
                            args: string[];
                        }[];
                        output: string;
                        executable: string;
                    } | {
                        /** @constant */
                        kind: "binary";
                        commands: {
                            command: string;
                            args: string[];
                        }[];
                        output: string;
                        executable: string;
                    };
                } | {
                    /** @constant */
                    kind: "marketplace";
                    /** @description The marketplace that lists the plugin. Claude Code marketplaces are supported. */
                    marketplace: {
                        /** @constant */
                        kind: "claude";
                        /**
                         * Format: uri
                         * @description Public HTTPS Git clone URL of a repository with .claude-plugin/marketplace.json.
                         */
                        url: string;
                        /** @description Full 40-character commit ID of the marketplace. Branches and tags are refused. */
                        revision: string;
                    };
                    /** @description Plugin name as the marketplace lists it. */
                    plugin: string;
                    /** @description Exact plugin version the marketplace lists. Preparation fails on a mismatch. */
                    version: string;
                };
                /** @description Shell commands, or {"script": "setup/x.sh"} files beside eval.json, that install or configure the interface inside every trial sandbox, after Malm installs source and before the agent starts. Run as root with the trial secrets; a non-zero exit stops that trial as a setup failure. A script file runs with bash from a root-only copy of the uploaded inputs, so it can read the files beside it. Never put secret values here. Each command is at most 4096 characters. */
                setup?: (string | {
                    /** @description Path relative to eval.json of a Bash script. Setup uploads it by itself. */
                    script: string;
                })[];
                /** @description What every trial sandbox must offer besides the interface. docker: true installs Docker and starts its daemon before setup, and lets the agent run docker and docker compose without sudo, which gives the agent root inside the sandbox. E2B and SlashInfra sandboxes only. Off by default. */
                environment?: {
                    docker?: boolean;
                };
                interface: {
                    /** @constant */
                    kind: "cli";
                    command: string;
                    /** @description Arguments for an offline, read-only readiness command, such as ["--version"]. Runs as the trial user during preparation, without credentials; on local Docker also without network access. Omit only when the CLI has no supported offline probe. */
                    readiness_args?: string[];
                } | {
                    /** @constant */
                    kind: "mcp-stdio";
                    /** @description Server name the agent uses; MCP calls are attributed to it. */
                    server_name: string;
                    /** @description Executable that starts the local server process. */
                    command: string;
                    /** @description Arguments passed to the server command. */
                    args?: string[];
                } | {
                    /** @constant */
                    kind: "mcp-http";
                    /** @description Server name the agent uses; MCP calls are attributed to it. */
                    server_name: string;
                    /**
                     * Format: uri
                     * @description HTTPS endpoint of the remote MCP server.
                     */
                    url: string;
                    /** @description Optional header authentication for the remote server. */
                    auth?: {
                        /** @description HTTP header that carries the credential, usually Authorization. */
                        header: string;
                        /** @description Environment variable holding the API key. Reference it from env; never store the value here. */
                        key_env: string;
                        /** @description Optional value prepended to the credential, such as "Bearer ". */
                        prefix?: string;
                    };
                } | {
                    /** @constant */
                    kind: "plugin";
                    /**
                     * @description Plugin package format. When omitted, Malm detects it from the package files; set it if detection is ambiguous.
                     * @enum {string}
                     */
                    format?: "claude" | "codex" | "opencode" | "agent-plugins";
                    /** @description OpenCode module entry relative to the plugin root, when the package has no main export. */
                    entry?: string;
                    /** @description Plugin CLI executables to record. Do not select coding-agent or runtime executables. */
                    commands?: string[];
                };
                /** @description Explicit customer-authorized connection check in the prepared sandbox before paid model calls; may call external APIs. Never include secret values. */
                connection_check?: {
                    command: string;
                    args?: string[];
                };
                /** @description Environment values for the evaluation. Use organization secret references for API keys; never store secret values here. Names that change how the sandbox runs are refused: those starting with `MALM_`, `DOCKER_`, `PYTHON`, `LD_`, `DYLD_`, `NPM_CONFIG_`, `PNPM_`, `NODE_`, `GIT_` or `SSL_CERT_`, and exactly `CURL_CA_BUNDLE`, `BASH_ENV`, `ENV`, `PATH`, `HOME`, `SHELL`, `CDPATH`, `ANTHROPIC_BASE_URL` or `OPENAI_BASE_URL`. */
                env?: {
                    [key: string]: {
                        /** @constant */
                        kind: "env";
                        from_env: string;
                    } | {
                        /** @description Name of an organization trial secret whose value this variable receives. Its owner saves it in their browser, on the page malm secrets connect <name> prints. */
                        secret: string;
                        /**
                         * Format: uuid
                         * @description Secret ID pinned by setup. Set together with revision.
                         */
                        id?: string;
                        /** @description Secret revision pinned by setup. Set together with id. */
                        revision?: number;
                    };
                };
                /** @description Who runs the trials, reviews them and analyzes the results. Each agent names its own credential in auth. */
                agents: {
                    /** @description The agents every scenario runs on. Each one is a separate set of trials. */
                    trials: ({
                        /** @constant */
                        harness: "claude";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /**
                         * @description Where the model is served: "anthropic", the default.
                         * @default anthropic
                         * @enum {string}
                         */
                        host: "anthropic";
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "claude-plan";
                        };
                    } | {
                        /** @constant */
                        harness: "codex";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /**
                         * @description Where the model is served: "openai", the default.
                         * @default openai
                         * @enum {string}
                         */
                        host: "openai";
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "chatgpt-plan";
                        };
                    } | {
                        /** @constant */
                        harness: "opencode";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "opencode-go-plan";
                        };
                        /**
                         * @description Where the model is served: "anthropic", "openai", "deepseek", "opencode-go". Leave it out to call the lab's own API, when the lab is one of these.
                         * @enum {string}
                         */
                        host?: "anthropic" | "openai" | "deepseek" | "opencode-go";
                    })[];
                    /** @description The agent, model and credential that review every trial. Leave it out to review each trial with its own agent, model and credential. */
                    reviewer?: {
                        /** @constant */
                        harness: "claude";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /**
                         * @description Where the model is served: "anthropic", the default.
                         * @default anthropic
                         * @enum {string}
                         */
                        host: "anthropic";
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "claude-plan";
                        };
                    } | {
                        /** @constant */
                        harness: "codex";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /**
                         * @description Where the model is served: "openai", the default.
                         * @default openai
                         * @enum {string}
                         */
                        host: "openai";
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "chatgpt-plan";
                        };
                    } | {
                        /** @constant */
                        harness: "opencode";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "opencode-go-plan";
                        };
                        /**
                         * @description Where the model is served: "anthropic", "openai", "deepseek", "opencode-go". Leave it out to call the lab's own API, when the lab is one of these.
                         * @enum {string}
                         */
                        host?: "anthropic" | "openai" | "deepseek" | "opencode-go";
                    };
                    /** @description The agent, model and credential that run the analysis. Leave it out to analyze with the chosen trial agent, model and credential. */
                    analyst?: {
                        /** @constant */
                        harness: "claude";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /**
                         * @description Where the model is served: "anthropic", the default.
                         * @default anthropic
                         * @enum {string}
                         */
                        host: "anthropic";
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "claude-plan";
                        };
                    } | {
                        /** @constant */
                        harness: "codex";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /**
                         * @description Where the model is served: "openai", the default.
                         * @default openai
                         * @enum {string}
                         */
                        host: "openai";
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "chatgpt-plan";
                        };
                    } | {
                        /** @constant */
                        harness: "opencode";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "opencode-go-plan";
                        };
                        /**
                         * @description Where the model is served: "anthropic", "openai", "deepseek", "opencode-go". Leave it out to call the lab's own API, when the lab is one of these.
                         * @enum {string}
                         */
                        host?: "anthropic" | "openai" | "deepseek" | "opencode-go";
                    };
                };
                /**
                 * @description Trial execution settings. repetitions and concurrency default to 1. Every sandbox has an open network; settings.network is rejected.
                 * @default {
                 *       "repetitions": 1,
                 *       "concurrency": 1
                 *     }
                 */
                settings: {
                    /**
                     * @description Times each scenario runs for every agent. Each repetition is a separate trial.
                     * @default 1
                     */
                    repetitions: number;
                    /**
                     * @description Maximum trials that may run at the same time. The server may apply a lower limit. Automatic reviews do not count: the server runs as many more at once per execution, at most 8.
                     * @default 1
                     */
                    concurrency: number;
                };
                scenarios: {
                    id: string;
                    prompt: string;
                    /** @description Post-task AI-reviewed expectations that contribute to scenario verdicts and execution pass rates. A separate reviewer reviews each one against a snapshot of the finished trial. */
                    expectations?: {
                        id: string;
                        text: string;
                    }[];
                    preparation?: {
                        /** @description Relative path to one folder beside eval.json; its contents are copied into the trial working directory before the task. setup.sh and .malm-preparation.sh are reserved at its root. */
                        directory?: string;
                        /** @description Relative path to a Bash script that runs in the trial working directory before the task starts. */
                        script?: string;
                    };
                    requirements?: (({
                        id: string;
                        description?: string;
                        /** @constant */
                        kind: "cli";
                        /** @description At least one observed invocation must match an alternative and satisfy every expectation. */
                        match: {
                            any_of: {
                                /** @description Observed command and leading arguments. */
                                prefix: string[];
                                /** @description Long options that must be present as their own word. The value is not checked, so `--coerce v2` matches `--coerce`. Short aliases such as `-r` never match. */
                                flags?: string[];
                                /** @description Long options that must carry the given value, as `--name value` or `--name=value`. The next word is read as the value. Short aliases such as `-r` never match. */
                                options?: {
                                    [key: string]: string;
                                };
                            }[];
                        };
                        expect: {
                            exit_code?: number;
                            output_contains?: string[];
                            output?: ({
                                /** @constant */
                                kind: "equals";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description Expected JSON value at this path. */
                                value: components["schemas"]["shared_schema1"];
                            } | {
                                /** @constant */
                                kind: "same-as";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description ID of an earlier CLI, MCP or tool requirement. */
                                requirement_id: string;
                                /**
                                 * @description Compare against call arguments or output.
                                 * @enum {string}
                                 */
                                from: "arguments" | "output";
                                /** @description Path into the referenced call argument or output. */
                                from_path: string[];
                            })[];
                        };
                    } | {
                        id: string;
                        description?: string;
                        /** @constant */
                        kind: "mcp";
                        /** @description At least one call matching the tool (or any listed alternative) and specified input fields must satisfy every expectation. */
                        match: {
                            server?: string;
                            tool: string | string[];
                            arguments?: ({
                                /** @constant */
                                kind: "equals";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description Expected JSON value at this path. */
                                value: components["schemas"]["shared_schema1"];
                            } | {
                                /** @constant */
                                kind: "same-as";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description ID of an earlier CLI, MCP or tool requirement. */
                                requirement_id: string;
                                /**
                                 * @description Compare against call arguments or output.
                                 * @enum {string}
                                 */
                                from: "arguments" | "output";
                                /** @description Path into the referenced call argument or output. */
                                from_path: string[];
                            })[];
                        };
                        expect: {
                            success?: boolean;
                            output_contains?: string[];
                            output?: ({
                                /** @constant */
                                kind: "equals";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description Expected JSON value at this path. */
                                value: components["schemas"]["shared_schema1"];
                            } | {
                                /** @constant */
                                kind: "same-as";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description ID of an earlier CLI, MCP or tool requirement. */
                                requirement_id: string;
                                /**
                                 * @description Compare against call arguments or output.
                                 * @enum {string}
                                 */
                                from: "arguments" | "output";
                                /** @description Path into the referenced call argument or output. */
                                from_path: string[];
                            })[];
                        };
                    } | {
                        id: string;
                        description?: string;
                        /** @constant */
                        kind: "tool";
                        match: {
                            tool: string | string[];
                            arguments?: ({
                                /** @constant */
                                kind: "equals";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description Expected JSON value at this path. */
                                value: components["schemas"]["shared_schema1"];
                            } | {
                                /** @constant */
                                kind: "same-as";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description ID of an earlier CLI, MCP or tool requirement. */
                                requirement_id: string;
                                /**
                                 * @description Compare against call arguments or output.
                                 * @enum {string}
                                 */
                                from: "arguments" | "output";
                                /** @description Path into the referenced call argument or output. */
                                from_path: string[];
                            })[];
                        };
                        expect: {
                            success?: boolean;
                            output_contains?: string[];
                            output?: ({
                                /** @constant */
                                kind: "equals";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description Expected JSON value at this path. */
                                value: components["schemas"]["shared_schema1"];
                            } | {
                                /** @constant */
                                kind: "same-as";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description ID of an earlier CLI, MCP or tool requirement. */
                                requirement_id: string;
                                /**
                                 * @description Compare against call arguments or output.
                                 * @enum {string}
                                 */
                                from: "arguments" | "output";
                                /** @description Path into the referenced call argument or output. */
                                from_path: string[];
                            })[];
                        };
                    } | {
                        id: string;
                        description?: string;
                        /** @constant */
                        kind: "file";
                        path: string;
                        expect: {
                            exists?: boolean;
                            nonempty?: boolean;
                            sha256?: string;
                        };
                    } | {
                        id: string;
                        description?: string;
                        /** @constant */
                        kind: "call-limit";
                        /** @description Maximum task-phase calls to the evaluated CLI, MCP or plugin interface. Help calls and retries count; unrelated shell commands and debrief actions do not. A trial with no interface calls fails as product not used. */
                        max_calls: number;
                    } | {
                        id: string;
                        description?: string;
                        /** @constant */
                        kind: "sequence";
                        /** @description Distinct CLI, MCP or tool requirement IDs in expected order. Passing calls must complete before the next starts; unrelated calls and retries are allowed. */
                        steps: string[];
                    }) | {
                        id: string;
                        description?: string;
                        /** @constant */
                        kind: "linear-observation";
                    })[];
                    observation?: {
                        /** @constant */
                        kind: "linear_mtest_update";
                        /** @description Pinned static Secret holding the read-only Linear API token. `malm eval setup` synchronizes it like an environment reference; credential files are not supported. */
                        read_secret: {
                            secret: string;
                            /**
                             * Format: uuid
                             * @description Secret ID pinned by setup. Set together with revision.
                             */
                            id?: string;
                            /** @description Secret revision pinned by setup. Set together with id. */
                            revision?: number;
                        };
                        allocations: {
                            agent_index: number;
                            repetition: number;
                            /** Format: uuid */
                            issue_id: string;
                        }[];
                    };
                }[];
            };
            revision: number;
            created_by: {
                /** @enum {string} */
                kind: "api-key" | "user";
                id: string;
            };
            /** Format: date-time */
            created_at: string;
            /** Format: date-time */
            updated_at: string;
        };
        evaluationListInput: {
            items: {
                /** Format: uuid */
                id: string;
                /** Format: uuid */
                org_id: string;
                name: string;
                revision: number;
                created_by: {
                    /** @enum {string} */
                    kind: "api-key" | "user";
                    id: string;
                };
                /** Format: date-time */
                created_at: string;
                /** Format: date-time */
                updated_at: string;
                scenario_count: number;
                agents: {
                    harness: string;
                    model: string;
                    host: string;
                }[];
                last_execution_status: ("queued" | "preparing" | "running" | "finalizing" | "completed" | "failed" | "stopping" | "cancelled" | "unknown") | null;
                last_execution_verdict: ("passed" | "failed" | "incomplete") | null;
                last_execution_mark: ("passed" | "failed" | "mixed" | "queued" | "running" | "unavailable") | null;
                last_executed_at: string | null;
            }[];
            next_cursor: string | null;
        };
        evaluationUpdateInput: {
            /** @description Human-readable evaluation name. */
            name?: string;
            config: {
                /** @description Human-readable evaluation name. */
                name: string;
                /** @description Assigned by Malm at setup and recorded in .malm/eval.lock.json beside eval.json. Leave it out of eval.json. */
                evaluation_id?: string;
                /** @description The product and company being evaluated. Shown in result artifacts. */
                company: {
                    /** @description Stable company identity across its products and evaluations. Example: acme. */
                    id: string;
                    /** @description Official company name, not an evaluation title. Example: Acme, Inc. */
                    name: string;
                    /**
                     * Format: uri
                     * @description Optional public company logo URL. Never include credentials or private URLs.
                     */
                    logo_url?: string;
                    product: {
                        /** @description Stable identity of the real product across evaluations and interfaces. Reuse an existing product ID; do not substitute an evaluation ID or append a version/interface suffix. Example: acme. */
                        id: string;
                        /** @description Official product name only, not the evaluation title, interface or version. Example: Acme Search, not Acme seven research workflows or Acme CLI. */
                        name: string;
                    };
                };
                source?: {
                    /** @constant */
                    kind: "npm";
                    /** @description Published npm package name that provides the interface executable. */
                    package: string;
                    /** @description Exact published npm version, not a tag or range. */
                    version: string;
                } | {
                    /** @constant */
                    kind: "pypi";
                    /** @description Package name on PyPI that provides the interface executable. */
                    package: string;
                    /** @description Exact published Python version, not a range or URL. */
                    version: string;
                } | {
                    /** @constant */
                    kind: "local";
                    /** @description Path relative to eval.json. For a CLI, a raw 64-bit Linux ELF executable for the sandbox platform; scripts, archives and macOS binaries are rejected. For a plugin, the plugin folder; setup uploads its files. */
                    path: string;
                } | {
                    /** @constant */
                    kind: "package";
                    /** @description Path relative to eval.json of a packed npm package (.tgz) or Python wheel (.whl). CLI and stdio MCP only. */
                    path: string;
                    /** @description Version the package was packed with, recorded as the version under test. */
                    version: string;
                } | {
                    /** @constant */
                    kind: "download";
                    /**
                     * Format: uri
                     * @description HTTPS URL of the executable to download.
                     */
                    url: string;
                    /** @description SHA-256 checksum of the downloaded file. Preparation fails on a mismatch. */
                    sha256: string;
                } | {
                    /** @constant */
                    kind: "git-repository";
                    /**
                     * Format: uri
                     * @description Public HTTPS Git clone URL. Private repositories are not supported.
                     */
                    url: string;
                    /** @description Full 40-character commit ID. Branches and tags are refused. */
                    revision: string;
                    /** @description Folder inside the repository. Defaults to the repository root. */
                    directory?: string;
                    /** @description Files and directories under directory to use. A plugin defaults to the whole directory. */
                    include?: string[];
                } | {
                    /** @constant */
                    kind: "marketplace";
                    /** @description The marketplace that lists the plugin. Claude Code marketplaces are supported. */
                    marketplace: {
                        /** @constant */
                        kind: "claude";
                        /**
                         * Format: uri
                         * @description Public HTTPS Git clone URL of a repository with .claude-plugin/marketplace.json.
                         */
                        url: string;
                        /** @description Full 40-character commit ID of the marketplace. Branches and tags are refused. */
                        revision: string;
                    };
                    /** @description Plugin name as the marketplace lists it. */
                    plugin: string;
                    /** @description Exact plugin version the marketplace lists. Preparation fails on a mismatch. */
                    version: string;
                };
                /** @description Shell commands, or {"script": "setup/x.sh"} files beside eval.json, that install or configure the interface inside every trial sandbox, after Malm installs source and before the agent starts. Run as root with the trial secrets; a non-zero exit stops that trial as a setup failure. A script file runs with bash from a root-only copy of the uploaded inputs, so it can read the files beside it. Never put secret values here. Each command is at most 4096 characters. */
                setup?: (string | {
                    /** @description Path relative to eval.json of a Bash script. Setup uploads it by itself. */
                    script: string;
                })[];
                /** @description What every trial sandbox must offer besides the interface. docker: true installs Docker and starts its daemon before setup, and lets the agent run docker and docker compose without sudo, which gives the agent root inside the sandbox. E2B and SlashInfra sandboxes only. Off by default. */
                environment?: {
                    docker?: boolean;
                };
                interface: {
                    /** @constant */
                    kind: "cli";
                    command: string;
                    /** @description Arguments for an offline, read-only readiness command, such as ["--version"]. Runs as the trial user during preparation, without credentials; on local Docker also without network access. Omit only when the CLI has no supported offline probe. */
                    readiness_args?: string[];
                } | {
                    /** @constant */
                    kind: "mcp-stdio";
                    /** @description Server name the agent uses; MCP calls are attributed to it. */
                    server_name: string;
                    /** @description Executable that starts the local server process. */
                    command: string;
                    /** @description Arguments passed to the server command. */
                    args?: string[];
                } | {
                    /** @constant */
                    kind: "mcp-http";
                    /** @description Server name the agent uses; MCP calls are attributed to it. */
                    server_name: string;
                    /**
                     * Format: uri
                     * @description HTTPS endpoint of the remote MCP server.
                     */
                    url: string;
                    /** @description Optional header authentication for the remote server. */
                    auth?: {
                        /** @description HTTP header that carries the credential, usually Authorization. */
                        header: string;
                        /** @description Environment variable holding the API key. Reference it from env; never store the value here. */
                        key_env: string;
                        /** @description Optional value prepended to the credential, such as "Bearer ". */
                        prefix?: string;
                    };
                } | {
                    /** @constant */
                    kind: "plugin";
                    /**
                     * @description Plugin package format. When omitted, Malm detects it from the package files; set it if detection is ambiguous.
                     * @enum {string}
                     */
                    format?: "claude" | "codex" | "opencode" | "agent-plugins";
                    /** @description OpenCode module entry relative to the plugin root, when the package has no main export. */
                    entry?: string;
                    /** @description Plugin CLI executables to record. Do not select coding-agent or runtime executables. */
                    commands?: string[];
                };
                /** @description Explicit customer-authorized connection check in the prepared sandbox before paid model calls; may call external APIs. Never include secret values. */
                connection_check?: {
                    command: string;
                    args?: string[];
                };
                /** @description Environment values for the evaluation. Use organization secret references for API keys; never store secret values here. Names that change how the sandbox runs are refused: those starting with `MALM_`, `DOCKER_`, `PYTHON`, `LD_`, `DYLD_`, `NPM_CONFIG_`, `PNPM_`, `NODE_`, `GIT_` or `SSL_CERT_`, and exactly `CURL_CA_BUNDLE`, `BASH_ENV`, `ENV`, `PATH`, `HOME`, `SHELL`, `CDPATH`, `ANTHROPIC_BASE_URL` or `OPENAI_BASE_URL`. */
                env?: {
                    [key: string]: {
                        /** @constant */
                        kind: "env";
                        from_env: string;
                    } | {
                        /** @description Name of an organization trial secret whose value this variable receives. Its owner saves it in their browser, on the page malm secrets connect <name> prints. */
                        secret: string;
                        /**
                         * Format: uuid
                         * @description Secret ID pinned by setup. Set together with revision.
                         */
                        id?: string;
                        /** @description Secret revision pinned by setup. Set together with id. */
                        revision?: number;
                    };
                };
                /** @description Who runs the trials, reviews them and analyzes the results. Each agent names its own credential in auth. */
                agents: {
                    /** @description The agents every scenario runs on. Each one is a separate set of trials. */
                    trials: ({
                        /** @constant */
                        harness: "claude";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /**
                         * @description Where the model is served: "anthropic", the default.
                         * @default anthropic
                         * @enum {string}
                         */
                        host: "anthropic";
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "claude-plan";
                        };
                    } | {
                        /** @constant */
                        harness: "codex";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /**
                         * @description Where the model is served: "openai", the default.
                         * @default openai
                         * @enum {string}
                         */
                        host: "openai";
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "chatgpt-plan";
                        };
                    } | {
                        /** @constant */
                        harness: "opencode";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "opencode-go-plan";
                        };
                        /**
                         * @description Where the model is served: "anthropic", "openai", "deepseek", "opencode-go". Leave it out to call the lab's own API, when the lab is one of these.
                         * @enum {string}
                         */
                        host?: "anthropic" | "openai" | "deepseek" | "opencode-go";
                    })[];
                    /** @description The agent, model and credential that review every trial. Leave it out to review each trial with its own agent, model and credential. */
                    reviewer?: {
                        /** @constant */
                        harness: "claude";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /**
                         * @description Where the model is served: "anthropic", the default.
                         * @default anthropic
                         * @enum {string}
                         */
                        host: "anthropic";
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "claude-plan";
                        };
                    } | {
                        /** @constant */
                        harness: "codex";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /**
                         * @description Where the model is served: "openai", the default.
                         * @default openai
                         * @enum {string}
                         */
                        host: "openai";
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "chatgpt-plan";
                        };
                    } | {
                        /** @constant */
                        harness: "opencode";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "opencode-go-plan";
                        };
                        /**
                         * @description Where the model is served: "anthropic", "openai", "deepseek", "opencode-go". Leave it out to call the lab's own API, when the lab is one of these.
                         * @enum {string}
                         */
                        host?: "anthropic" | "openai" | "deepseek" | "opencode-go";
                    };
                    /** @description The agent, model and credential that run the analysis. Leave it out to analyze with the chosen trial agent, model and credential. */
                    analyst?: {
                        /** @constant */
                        harness: "claude";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /**
                         * @description Where the model is served: "anthropic", the default.
                         * @default anthropic
                         * @enum {string}
                         */
                        host: "anthropic";
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "claude-plan";
                        };
                    } | {
                        /** @constant */
                        harness: "codex";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /**
                         * @description Where the model is served: "openai", the default.
                         * @default openai
                         * @enum {string}
                         */
                        host: "openai";
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "chatgpt-plan";
                        };
                    } | {
                        /** @constant */
                        harness: "opencode";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "opencode-go-plan";
                        };
                        /**
                         * @description Where the model is served: "anthropic", "openai", "deepseek", "opencode-go". Leave it out to call the lab's own API, when the lab is one of these.
                         * @enum {string}
                         */
                        host?: "anthropic" | "openai" | "deepseek" | "opencode-go";
                    };
                };
                /**
                 * @description Trial execution settings. repetitions and concurrency default to 1. Every sandbox has an open network; settings.network is rejected.
                 * @default {
                 *       "repetitions": 1,
                 *       "concurrency": 1
                 *     }
                 */
                settings: {
                    /**
                     * @description Times each scenario runs for every agent. Each repetition is a separate trial.
                     * @default 1
                     */
                    repetitions: number;
                    /**
                     * @description Maximum trials that may run at the same time. The server may apply a lower limit. Automatic reviews do not count: the server runs as many more at once per execution, at most 8.
                     * @default 1
                     */
                    concurrency: number;
                };
                scenarios: {
                    id: string;
                    prompt: string;
                    /** @description Post-task AI-reviewed expectations that contribute to scenario verdicts and execution pass rates. A separate reviewer reviews each one against a snapshot of the finished trial. */
                    expectations?: {
                        id: string;
                        text: string;
                    }[];
                    preparation?: {
                        /** @description Relative path to one folder beside eval.json; its contents are copied into the trial working directory before the task. setup.sh and .malm-preparation.sh are reserved at its root. */
                        directory?: string;
                        /** @description Relative path to a Bash script that runs in the trial working directory before the task starts. */
                        script?: string;
                    };
                    requirements?: ({
                        id: string;
                        description?: string;
                        /** @constant */
                        kind: "cli";
                        /** @description At least one observed invocation must match an alternative and satisfy every expectation. */
                        match: {
                            any_of: {
                                /** @description Observed command and leading arguments. */
                                prefix: string[];
                                /** @description Long options that must be present as their own word. The value is not checked, so `--coerce v2` matches `--coerce`. Short aliases such as `-r` never match. */
                                flags?: string[];
                                /** @description Long options that must carry the given value, as `--name value` or `--name=value`. The next word is read as the value. Short aliases such as `-r` never match. */
                                options?: {
                                    [key: string]: string;
                                };
                            }[];
                        };
                        expect: {
                            exit_code?: number;
                            output_contains?: string[];
                            output?: ({
                                /** @constant */
                                kind: "equals";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description Expected JSON value at this path. */
                                value: components["schemas"]["shared_schema1"];
                            } | {
                                /** @constant */
                                kind: "same-as";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description ID of an earlier CLI, MCP or tool requirement. */
                                requirement_id: string;
                                /**
                                 * @description Compare against call arguments or output.
                                 * @enum {string}
                                 */
                                from: "arguments" | "output";
                                /** @description Path into the referenced call argument or output. */
                                from_path: string[];
                            })[];
                        };
                    } | {
                        id: string;
                        description?: string;
                        /** @constant */
                        kind: "mcp";
                        /** @description At least one call matching the tool (or any listed alternative) and specified input fields must satisfy every expectation. */
                        match: {
                            server?: string;
                            tool: string | string[];
                            arguments?: ({
                                /** @constant */
                                kind: "equals";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description Expected JSON value at this path. */
                                value: components["schemas"]["shared_schema1"];
                            } | {
                                /** @constant */
                                kind: "same-as";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description ID of an earlier CLI, MCP or tool requirement. */
                                requirement_id: string;
                                /**
                                 * @description Compare against call arguments or output.
                                 * @enum {string}
                                 */
                                from: "arguments" | "output";
                                /** @description Path into the referenced call argument or output. */
                                from_path: string[];
                            })[];
                        };
                        expect: {
                            success?: boolean;
                            output_contains?: string[];
                            output?: ({
                                /** @constant */
                                kind: "equals";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description Expected JSON value at this path. */
                                value: components["schemas"]["shared_schema1"];
                            } | {
                                /** @constant */
                                kind: "same-as";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description ID of an earlier CLI, MCP or tool requirement. */
                                requirement_id: string;
                                /**
                                 * @description Compare against call arguments or output.
                                 * @enum {string}
                                 */
                                from: "arguments" | "output";
                                /** @description Path into the referenced call argument or output. */
                                from_path: string[];
                            })[];
                        };
                    } | {
                        id: string;
                        description?: string;
                        /** @constant */
                        kind: "tool";
                        match: {
                            tool: string | string[];
                            arguments?: ({
                                /** @constant */
                                kind: "equals";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description Expected JSON value at this path. */
                                value: components["schemas"]["shared_schema1"];
                            } | {
                                /** @constant */
                                kind: "same-as";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description ID of an earlier CLI, MCP or tool requirement. */
                                requirement_id: string;
                                /**
                                 * @description Compare against call arguments or output.
                                 * @enum {string}
                                 */
                                from: "arguments" | "output";
                                /** @description Path into the referenced call argument or output. */
                                from_path: string[];
                            })[];
                        };
                        expect: {
                            success?: boolean;
                            output_contains?: string[];
                            output?: ({
                                /** @constant */
                                kind: "equals";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description Expected JSON value at this path. */
                                value: components["schemas"]["shared_schema1"];
                            } | {
                                /** @constant */
                                kind: "same-as";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description ID of an earlier CLI, MCP or tool requirement. */
                                requirement_id: string;
                                /**
                                 * @description Compare against call arguments or output.
                                 * @enum {string}
                                 */
                                from: "arguments" | "output";
                                /** @description Path into the referenced call argument or output. */
                                from_path: string[];
                            })[];
                        };
                    } | {
                        id: string;
                        description?: string;
                        /** @constant */
                        kind: "file";
                        path: string;
                        expect: {
                            exists?: boolean;
                            nonempty?: boolean;
                            sha256?: string;
                        };
                    } | {
                        id: string;
                        description?: string;
                        /** @constant */
                        kind: "call-limit";
                        /** @description Maximum task-phase calls to the evaluated CLI, MCP or plugin interface. Help calls and retries count; unrelated shell commands and debrief actions do not. A trial with no interface calls fails as product not used. */
                        max_calls: number;
                    } | {
                        id: string;
                        description?: string;
                        /** @constant */
                        kind: "sequence";
                        /** @description Distinct CLI, MCP or tool requirement IDs in expected order. Passing calls must complete before the next starts; unrelated calls and retries are allowed. */
                        steps: string[];
                    })[];
                }[];
                /** @description Optional JSON Schema URL for editor validation. Authoring-only; the synchronized definition omits it. */
                $schema?: string;
            };
            expected_revision: number;
        };
        executionTrialSummaryInput: {
            trial_id: string;
            scenario_id: string;
            coding_agent_index: number;
            repetition: number;
            attempt: number;
            /** @enum {string} */
            status: "queued" | "preparing" | "running" | "finalizing" | "completed" | "failed" | "stopping" | "cancelled" | "unknown";
            is_retained: boolean;
            started_at: string | null;
            finished_at: string | null;
            checkpoint: {
                bytes: number;
                sha256: string;
            } | null;
        };
        executionTrialPageInput: {
            /** Format: uuid */
            org_id: string;
            /** Format: uuid */
            evaluation_id: string;
            /** Format: uuid */
            execution_id: string;
            items: components["schemas"]["executionTrialSummaryInput"][];
            next_cursor: string | null;
            selection_sha256?: string;
            materialization?: {
                total: number;
                cursor: number;
                complete: boolean;
            };
        };
        trialGradeHistoryInput: {
            /** Format: uuid */
            org_id: string;
            /** Format: uuid */
            evaluation_id: string;
            /** Format: uuid */
            execution_id: string;
            trial_id: string;
            items: components["schemas"]["trialGradeSummaryInput"][];
            next_cursor: number | null;
            attempt: number;
        };
        trialGradeSummaryInput: {
            revision: number;
            /** Format: uuid */
            request_id: string;
            /** Format: uuid */
            grade_id: string;
            baseline_sha256: string | null;
            /** @enum {string} */
            status: "queued" | "preparing" | "running" | "finalizing" | "completed" | "failed" | "stopping" | "cancelled" | "unknown";
            /** Format: date-time */
            created_at: string;
            checkpoint: {
                bytes: number;
                sha256: string;
            } | null;
        };
        trialAttemptHistoryInput: {
            /** Format: uuid */
            org_id: string;
            /** Format: uuid */
            evaluation_id: string;
            /** Format: uuid */
            execution_id: string;
            trial_id: string;
            items: components["schemas"]["trialAttemptSummaryInput"][];
            next_cursor: number | null;
        };
        trialAttemptSummaryInput: {
            attempt: number;
            /** Format: uuid */
            request_id: string;
            /** @enum {string} */
            status: "queued" | "preparing" | "running" | "finalizing" | "completed" | "failed" | "stopping" | "cancelled" | "unknown";
            checkpoint: {
                bytes: number;
                sha256: string;
            } | null;
            /** Format: date-time */
            created_at: string;
            /** Format: date-time */
            updated_at: string;
            released_at: string | null;
        };
        inputReferenceInput: {
            key: string;
            sha256: string;
            bytes: number;
            revision: number;
        };
        inputPlanRequestInput: {
            expected_revision: number;
            files: {
                path: string;
                bytes: number;
                sha256: string;
                /** @constant */
                executable?: true;
            }[];
            /** @constant */
            build?: true;
        };
        inputUploadPlanInput: {
            /** Format: uuid */
            id: string;
            revision: number;
            /** Format: date-time */
            expires_at: string;
            /** @enum {string} */
            state: "open" | "sealed";
            files: {
                path: string;
                bytes: number;
                sha256: string;
                /** @constant */
                executable?: true;
            }[];
            completed: number[];
            /** @constant */
            build?: true;
        };
        controllerResultPageResponseInput: {
            checkpoint_sha256: string;
            page: {
                /** Format: uuid */
                org_id: string;
                /** Format: uuid */
                evaluation_id: string;
                /** Format: uuid */
                execution_id: string;
                /** Format: uuid */
                request_id: string;
                /** Format: uuid */
                controller_id: string;
                action_revision: number;
                /** @constant */
                protocol: "controller_result_page_v1";
                selection_sha256: string;
                entries: {
                    trial_id: string;
                    scenario_id: string;
                    coding_agent_index: number;
                    repetition: number;
                    attempt: number;
                    ordinal: number;
                    /** @enum {string} */
                    status: "completed" | "failed" | "cancelled" | "unknown";
                    task_may_have_started: boolean;
                    checkpoint: {
                        key: string;
                        bytes: number;
                        sha256: string;
                    } | null;
                    grading?: {
                        manifest_sha256: string;
                        trial_id: string;
                        attempt: number;
                        grade_sha256: string | null;
                        /** @enum {string} */
                        verdict: "passed" | "failed" | "incomplete";
                    };
                    grading_revision?: {
                        /** Format: uuid */
                        org_id: string;
                        /** Format: uuid */
                        evaluation_id: string;
                        /** Format: uuid */
                        execution_id: string;
                        /** Format: uuid */
                        request_id: string;
                        /** Format: uuid */
                        controller_id: string;
                        action_revision: number;
                        /** @constant */
                        protocol: "controller_saved_trial_head_v1";
                        /** Format: uuid */
                        grade_id: string;
                        trial_id: string;
                        attempt: number;
                        source_sha256: string;
                        checkpoint: {
                            key: string;
                            bytes: number;
                            sha256: string;
                        };
                        grade_sha256: string;
                        /** @enum {string} */
                        verdict: "passed" | "failed" | "incomplete";
                        judge_state?: {
                            path: string;
                            sha256: string;
                        };
                    };
                }[];
                next: {
                    key: string;
                    bytes: number;
                    sha256: string;
                } | null;
            } | null;
        };
        executionVisibilityRequestInput: {
            /** @enum {string} */
            visibility: "private" | "public";
        };
        executionVisibilityResponseInput: {
            /** @enum {string} */
            visibility: "private" | "public";
            copy_state: ("pending" | "copied" | "failed") | null;
        };
        executionResultsResponseInput: {
            /** @constant */
            schema_version: "0.4.0";
            /** Format: date-time */
            generated_at: string;
            evaluation_id: string;
            execution: {
                execution_id: string;
                /** @description The product and company being evaluated. Shown in result artifacts. */
                company: {
                    /** @description Stable company identity across its products and evaluations. Example: acme. */
                    id: string;
                    /** @description Official company name, not an evaluation title. Example: Acme, Inc. */
                    name: string;
                    /**
                     * Format: uri
                     * @description Optional public company logo URL. Never include credentials or private URLs.
                     */
                    logo_url?: string;
                    product: {
                        /** @description Stable identity of the real product across evaluations and interfaces. Reuse an existing product ID; do not substitute an evaluation ID or append a version/interface suffix. Example: acme. */
                        id: string;
                        /** @description Official product name only, not the evaluation title, interface or version. Example: Acme Search, not Acme seven research workflows or Acme CLI. */
                        name: string;
                    };
                };
                /** @enum {string} */
                status: "running" | "completed" | "failed" | "cancelled";
                /** Format: date-time */
                created_at: string;
                finished_at: string | null;
                failure: {
                    code: string;
                    /** @enum {string} */
                    stage: "readiness" | "initialization" | "task-preparation" | "execution" | "finalization";
                    message: string;
                    hint: string;
                } | null;
                finalization_errors: {
                    code: string;
                    /** @enum {string} */
                    stage: "readiness" | "initialization" | "task-preparation" | "execution" | "finalization";
                    message: string;
                    hint: string;
                }[];
                grading_errors: string[];
                /** @enum {string} */
                interface: "cli" | "mcp" | "plugin";
                candidate: {
                    /** @enum {string} */
                    kind: "cli" | "mcp-stdio" | "mcp-http" | "plugin";
                    /** @enum {string} */
                    format?: "claude" | "codex" | "opencode" | "agent-plugins";
                    components?: {
                        /** @constant */
                        kind: "plugin";
                        skills: string[];
                        mcp_servers: string[];
                        extensions: string[];
                    };
                    source?: {
                        /** @constant */
                        kind: "npm";
                        /** @description Published npm package name that provides the interface executable. */
                        package: string;
                        /** @description Exact published npm version, not a tag or range. */
                        version: string;
                    } | {
                        /** @constant */
                        kind: "pypi";
                        /** @description Package name on PyPI that provides the interface executable. */
                        package: string;
                        /** @description Exact published Python version, not a range or URL. */
                        version: string;
                    } | {
                        /** @constant */
                        kind: "go";
                        /** @description Go module that owns the command package. */
                        module: string;
                        /** @description Go command package to install; it must be the module or belong to it. */
                        package: string;
                        /** @description Exact Go module version, such as v1.2.3 or a full pseudo-version. */
                        version: string;
                    } | {
                        /** @constant */
                        kind: "cargo";
                        /** @description Package name published on crates.io. */
                        package: string;
                        /** @description Exact published crate version. */
                        version: string;
                    } | {
                        /** @constant */
                        kind: "local";
                        /** @description Path relative to eval.json. For a CLI, a raw 64-bit Linux ELF executable for the sandbox platform; scripts, archives and macOS binaries are rejected. For a plugin, the plugin folder; setup uploads its files. */
                        path: string;
                    } | {
                        /** @constant */
                        kind: "package";
                        /** @description Path relative to eval.json of a packed npm package (.tgz) or Python wheel (.whl). CLI and stdio MCP only. */
                        path: string;
                        /** @description Version the package was packed with, recorded as the version under test. */
                        version: string;
                    } | {
                        /** @constant */
                        kind: "download";
                        /**
                         * Format: uri
                         * @description HTTPS URL of the executable to download.
                         */
                        url: string;
                        /** @description SHA-256 checksum of the downloaded file. Preparation fails on a mismatch. */
                        sha256: string;
                    } | {
                        /** @constant */
                        kind: "git-repository";
                        /**
                         * Format: uri
                         * @description Public HTTPS Git clone URL. Private repositories are not supported.
                         */
                        url: string;
                        /** @description Full 40-character commit ID. Branches and tags are refused. */
                        revision: string;
                        /** @description Folder inside the repository. Defaults to the repository root. */
                        directory?: string;
                        /** @description Files and directories under directory to use. A plugin defaults to the whole directory. */
                        include?: string[];
                        build?: {
                            /** @constant */
                            kind: "node";
                            /** @enum {string} */
                            package_manager: "npm" | "pnpm";
                            script?: string;
                        } | {
                            /** @constant */
                            kind: "python";
                            executable: string;
                        } | {
                            /** @constant */
                            kind: "go";
                            commands: {
                                command: string;
                                args: string[];
                            }[];
                            output: string;
                            executable: string;
                        } | {
                            /** @constant */
                            kind: "rust";
                            commands: {
                                command: string;
                                args: string[];
                            }[];
                            output: string;
                            executable: string;
                        } | {
                            /** @constant */
                            kind: "binary";
                            commands: {
                                command: string;
                                args: string[];
                            }[];
                            output: string;
                            executable: string;
                        };
                    } | {
                        /** @constant */
                        kind: "marketplace";
                        /** @description The marketplace that lists the plugin. Claude Code marketplaces are supported. */
                        marketplace: {
                            /** @constant */
                            kind: "claude";
                            /**
                             * Format: uri
                             * @description Public HTTPS Git clone URL of a repository with .claude-plugin/marketplace.json.
                             */
                            url: string;
                            /** @description Full 40-character commit ID of the marketplace. Branches and tags are refused. */
                            revision: string;
                        };
                        /** @description Plugin name as the marketplace lists it. */
                        plugin: string;
                        /** @description Exact plugin version the marketplace lists. Preparation fails on a mismatch. */
                        version: string;
                    };
                    name: string;
                    version?: string;
                    sha256?: string;
                    commit?: string;
                };
                summary: {
                    passed: number;
                    failed: number;
                    ungradable: number;
                    errors: number;
                    not_graded: number;
                    total: number;
                    graded: number;
                    pass_rate: number | null;
                    coverage: number | null;
                };
                takeaway?: {
                    text: string;
                    /** @enum {string} */
                    outcome: "passed" | "failed" | "incomplete";
                    trial_ids: string[];
                };
                coding_agents: {
                    /** @enum {string} */
                    coding_agent: "codex" | "claude" | "opencode";
                    model: string;
                    /** @enum {string} */
                    host?: "anthropic" | "openai" | "deepseek" | "opencode-go";
                    /** @enum {string} */
                    auth_method: "api-key" | "chatgpt-plan" | "claude-plan" | "opencode-go-plan";
                    summary: {
                        passed: number;
                        failed: number;
                        ungradable: number;
                        errors: number;
                        not_graded: number;
                        total: number;
                        graded: number;
                        pass_rate: number | null;
                        coverage: number | null;
                    };
                }[];
                scenarios: {
                    id: string;
                    task: string;
                    /** @enum {string} */
                    status: "passed" | "partial" | "failed" | "pending";
                }[];
                trials: {
                    trial_id: string;
                    attempt: number;
                    scenario_id: string;
                    repetition: number;
                    /** @enum {string} */
                    execution_status: "queued" | "running" | "completed" | "failed" | "cancelled" | "not_started";
                    /** Format: date-time */
                    started_at?: string;
                    /** Format: date-time */
                    finished_at?: string;
                    /** @enum {string} */
                    coding_agent: "codex" | "claude" | "opencode";
                    model: string;
                    /** @enum {string} */
                    host?: "anthropic" | "openai" | "deepseek" | "opencode-go";
                    /** @enum {string} */
                    auth_method: "api-key" | "chatgpt-plan" | "claude-plan" | "opencode-go-plan";
                    coding_agent_version?: string;
                    /** @enum {string} */
                    result: "passed" | "failed" | "ungradable" | "error" | "not_graded";
                    /** @enum {string} */
                    grade_status: "available" | "pending" | "unavailable";
                    /** @description A plan usage limit, revoked plan session or unavailable plan model that stopped the agent from producing target evidence. Execution errors stay separate from target failures. */
                    interruption?: {
                        code: string;
                        /** @enum {string} */
                        stage: "readiness" | "initialization" | "task-preparation" | "execution" | "finalization";
                        message: string;
                        hint: string;
                    };
                    judging?: {
                        /** @enum {string} */
                        status: "not_required" | "pending" | "capturing" | "queued" | "running" | "completed" | "error" | "cancelled" | "interrupted" | "unavailable";
                        /** @constant */
                        advisory: false;
                        completed: number;
                        required: number;
                        task_execution_id: string | null;
                        task_finished_at: string | null;
                        evidence_ready_at: string | null;
                        queued_at: string | null;
                        started_at: string | null;
                        finished_at: string | null;
                        message: string | null;
                        /** Format: date-time */
                        claimed_at?: string;
                    };
                    grading?: {
                        /** @constant */
                        policy: "independent-v1";
                        task_execution_id: string | null;
                        task_outcome: ("completed" | "failed" | "cancelled") | null;
                        evidence_sha256: string | null;
                        checks_sha256: string | null;
                    };
                    trace: {
                        /** @constant */
                        status: "available";
                        path: string;
                    } | {
                        /** @constant */
                        status: "unavailable";
                    };
                    findings: {
                        requirement_id: string;
                        /** @enum {string} */
                        verdict: "pass" | "fail" | "ungradable" | "error";
                        explanation: string;
                        details?: {
                            command?: string;
                            evidence?: {
                                text: string;
                                truncated: boolean;
                            };
                            attempt?: {
                                number: number;
                                total: number;
                            };
                            assertions: {
                                description: string;
                                /** @enum {string} */
                                verdict: "passed" | "failed" | "ungradable";
                            }[];
                            trace_step_id?: number;
                            repetitions?: number[];
                        };
                    }[];
                    /** @description Task-phase calls to the interface under test, with or without a call-limit requirement. Unless coverage is complete, confirmed_calls is a lower bound. */
                    interface_calls?: {
                        confirmed_calls: number;
                        /** @enum {string} */
                        coverage: "complete" | "partial" | "unavailable";
                    };
                    reviews: {
                        expectation_id: string;
                        /** @enum {string} */
                        grade: "passed" | "failed" | "ungradable" | "pending" | "error";
                        explanation: string;
                        supporting_interaction: string | null;
                        /** @constant */
                        attribution: "independent_judge";
                        judgment: {
                            /** Format: uuid */
                            judgment_id: string;
                            /** Format: uuid */
                            attempt_id: string;
                            sha256: string;
                        } | null;
                    }[];
                    limitations: string[];
                    feedback: {
                        /** @constant */
                        attribution: "agent_reported";
                        interface_usage: {
                            used: boolean;
                            explanation: string;
                        };
                        friction: {
                            interaction: string;
                            observation: string;
                            impact: string;
                            suggested_improvement: string | null;
                        }[];
                        helpful: {
                            interaction: string;
                            observation: string;
                            benefit: string;
                        }[];
                    } | null;
                    /** Format: date-time */
                    claimed_at?: string;
                    checks?: {
                        id: string;
                        /** @enum {string} */
                        kind: "requirement" | "expectation";
                        description: string | null;
                        /** @enum {string} */
                        verdict: "passed" | "failed" | "ungradable" | "pending";
                        explanation: string | null;
                        details?: {
                            command?: string;
                            evidence?: {
                                text: string;
                                truncated: boolean;
                            };
                            attempt?: {
                                number: number;
                                total: number;
                            };
                            assertions: {
                                description: string;
                                /** @enum {string} */
                                verdict: "passed" | "failed" | "ungradable";
                            }[];
                            trace_step_id?: number;
                            repetitions?: number[];
                        };
                    }[];
                    duration_ms: number | null;
                    facts?: {
                        input_tokens: number | null;
                        cached_tokens: number | null;
                        cache_write_tokens: number | null;
                        output_tokens: number | null;
                        turns: number | null;
                        actions: number | null;
                        duration_ms: number | null;
                        cost_usd: number | null;
                        price: {
                            model: string;
                            input_usd_per_mtok: number;
                            cached_input_usd_per_mtok: number | null;
                            cache_write_usd_per_mtok: number | null;
                            cache_write_1h_usd_per_mtok: number | null;
                            output_usd_per_mtok: number;
                            long_context: {
                                above_input_tokens: number;
                                input_usd_per_mtok: number;
                                cached_input_usd_per_mtok: number | null;
                                cache_write_usd_per_mtok: number | null;
                                cache_write_1h_usd_per_mtok: number | null;
                                output_usd_per_mtok: number;
                            } | null;
                            /** Format: uri */
                            source_url: string;
                            /** Format: date */
                            checked_on: string;
                        }[] | null;
                    };
                    medians?: {
                        cost_usd: number | null;
                        turns: number | null;
                        actions: number | null;
                        duration_ms: number | null;
                    };
                    median_deltas?: {
                        cost_usd: number | null;
                        turns: number | null;
                        actions: number | null;
                        duration_ms: number | null;
                    };
                }[];
                cells: {
                    scenario_id: string;
                    /** @enum {string} */
                    coding_agent: "codex" | "claude" | "opencode";
                    model: string;
                    /** @enum {string} */
                    host?: "anthropic" | "openai" | "deepseek" | "opencode-go";
                    /** @enum {string} */
                    auth_method: "api-key" | "chatgpt-plan" | "claude-plan" | "opencode-go-plan";
                    trials_passed: number;
                    trials_total: number;
                    /** @enum {string} */
                    status: "passed" | "partial" | "failed" | "pending";
                }[];
                p50_duration_ms?: number | null;
            };
            /** @constant */
            report: "report.html";
        };
        /** @description Public, redacted interaction trace for one evaluation trial. */
        executionTraceResponseInput: {
            /** @constant */
            schema_version: "0.2.0";
            /** Format: date-time */
            generated_at: string;
            evaluation_id: string;
            execution_id: string;
            trial_id: string;
            attempt: number;
            scenario_id: string;
            environment: {
                working_directory: string;
            } | null;
            steps: {
                step_id: number;
                /** Format: date-time */
                timestamp?: string;
                source: string;
                message: {
                    /** @enum {string} */
                    kind: "markdown" | "plain";
                    value: string;
                    truncated: boolean;
                } | null;
                tool_calls: {
                    id: string | null;
                    name: string;
                    label: string;
                    input: {
                        /** @enum {string} */
                        kind: "markdown" | "plain";
                        value: string;
                        truncated: boolean;
                    };
                    outputs: {
                        content: {
                            /** @enum {string} */
                            kind: "markdown" | "plain";
                            value: string;
                            truncated: boolean;
                        } | null;
                    }[];
                }[];
                outputs: {
                    call_id: string | null;
                    content: {
                        /** @enum {string} */
                        kind: "markdown" | "plain";
                        value: string;
                        truncated: boolean;
                    } | null;
                }[];
            }[];
            truncated: boolean;
        };
        analysisStatusInput: {
            /** Format: uuid */
            id: string;
            /** Format: uuid */
            evaluation_id: string;
            /** Format: uuid */
            execution_id: string;
            /** Format: uuid */
            source_request_id: string;
            source_sha256: string;
            is_source_current: boolean;
            is_settings_current: boolean;
            settings_sha256: string;
            reviewer: {
                /** @enum {string} */
                coding_agent: "codex" | "claude" | "opencode";
                model: string;
                /** @enum {string} */
                host?: "anthropic" | "openai" | "deepseek" | "opencode-go";
                reasoning_effort?: "high" | null;
            };
            /** @enum {string} */
            status: "queued" | "preparing" | "running" | "completed" | "error" | "cancelled";
            /** Format: date-time */
            created_at: string;
            /** Format: date-time */
            updated_at: string;
            finished_at: string | null;
            cancel_requested_at: string | null;
            released_at: string | null;
            message: string | null;
            reused_analysis_id: string | null;
            output: {
                key: string;
                bytes: number;
                sha256: string;
            } | null;
        };
        analysisCheckpointInput: {
            /** @constant */
            protocol: "evaluation_analysis_v1";
            /** Format: uuid */
            org_id: string;
            /** Format: uuid */
            evaluation_id: string;
            /** Format: uuid */
            execution_id: string;
            /** Format: uuid */
            analysis_id: string;
            /** Format: uuid */
            source_request_id: string;
            source_sha256: string;
            input_sha256: string;
            settings_sha256: string;
            /** @enum {string} */
            status: "completed" | "error" | "cancelled";
            files: {
                path: string;
                bytes: number;
                sha256: string;
            }[];
        };
        servedModelsInput: {
            hosts: {
                /** @enum {string} */
                host: "anthropic" | "openai" | "deepseek" | "opencode-go";
                listed: boolean;
                models: string[];
            }[];
        };
        executionSelectionInput: {
            trials?: string[];
            build?: {
                /** @constant */
                kind: "npm";
                /** @description Published npm package name that provides the interface executable. */
                package: string;
                /** @description Exact published npm version, not a tag or range. */
                version: string;
            } | {
                /** @constant */
                kind: "pypi";
                /** @description Package name on PyPI that provides the interface executable. */
                package: string;
                /** @description Exact published Python version, not a range or URL. */
                version: string;
            } | {
                /** @constant */
                kind: "mcp-url";
                /** Format: uri */
                url: string;
            } | {
                /** @constant */
                kind: "upload";
                /** Format: uuid */
                upload_id: string;
                /** @description Version the package was packed with, recorded as the version under test. */
                version: string;
            };
        };
        executionSubmissionInput: {
            trials?: string[];
            build?: {
                /** @constant */
                kind: "npm";
                /** @description Published npm package name that provides the interface executable. */
                package: string;
                /** @description Exact published npm version, not a tag or range. */
                version: string;
            } | {
                /** @constant */
                kind: "pypi";
                /** @description Package name on PyPI that provides the interface executable. */
                package: string;
                /** @description Exact published Python version, not a range or URL. */
                version: string;
            } | {
                /** @constant */
                kind: "mcp-url";
                /** Format: uri */
                url: string;
            } | {
                /** @constant */
                kind: "upload";
                /** Format: uuid */
                upload_id: string;
                /** @description Version the package was packed with, recorded as the version under test. */
                version: string;
            };
            /** Format: uuid */
            evaluation_id: string;
            /** Format: uuid */
            request_id: string;
            expected_revision: number;
            input_sha256: string;
            commit?: string;
            branch?: string;
        };
        executionInput: {
            /** Format: uuid */
            id: string;
            status_detail?: {
                observed_at: string | null;
                /** @enum {string} */
                stage: "queued" | "preparing" | "requested" | "running" | "stopping" | "finalizing" | "completed" | "failed" | "cancelled" | "unknown";
                total: number;
                wait: {
                    /** @enum {string} */
                    code: "awaiting_capture" | "awaiting_release" | "awaiting_receipt";
                    message: string;
                    trials: number;
                } | null;
                /** @default [] */
                trial_failures: {
                    code: string;
                    message: string;
                    next: string;
                    trial_id: string;
                    attempt: number;
                }[];
                /** @default null */
                preparation_failure: {
                    code: string;
                    message: string;
                    next: string;
                } | null;
                /** @default null */
                execution_failure: {
                    code: string;
                    message: string;
                    next: string;
                } | null;
                trials: {
                    queued: number;
                    preparing: number;
                    requested: number;
                    running: number;
                    stopping: number;
                    finalizing: number;
                    completed: number;
                    failed: number;
                    cancelled: number;
                    unknown: number;
                };
                automatic_reviews: {
                    total: number;
                    queued: number;
                    requested: number;
                    verified: number;
                    failed: number;
                    cancelled: number;
                    unknown: number;
                };
                verdicts: {
                    passed: number;
                    failed: number;
                    incomplete: number;
                };
                capture: {
                    complete: number;
                    pending: number;
                    unavailable: number;
                };
                release: {
                    verified: number;
                    pending_receipt: number;
                    not_started: number;
                    unreleased: number;
                    unverified: number;
                    released_unverified: number;
                };
                report: {
                    ready: boolean;
                    status: ("completed" | "failed" | "cancelled" | "unknown") | null;
                };
                timings: {
                    requested_at: string | null;
                    started_at: string | null;
                    captured_at: string | null;
                    released_at: string | null;
                    /** @default null */
                    review_requested_at: string | null;
                    /** @default null */
                    review_started_at: string | null;
                    /** @default null */
                    review_committed_at: string | null;
                };
            };
            /** @enum {string} */
            stage?: "trials" | "review" | "analysis" | "done";
            stages?: {
                trials: {
                    /** @enum {string} */
                    state: "not_started" | "running" | "completed" | "failed" | "cancelled" | "not_run";
                    done: number;
                    total: number;
                    failed: number;
                    reason?: string;
                };
                review: {
                    /** @enum {string} */
                    state: "not_started" | "running" | "completed" | "failed" | "cancelled" | "not_run";
                    done: number;
                    total: number;
                    failed: number;
                    reason?: string;
                };
                analysis: {
                    /** @enum {string} */
                    state: "not_started" | "running" | "completed" | "failed" | "cancelled" | "not_run";
                    done: number;
                    total: number;
                    failed: number;
                    reason?: string;
                };
            };
            verdict?: ("passed" | "failed" | "incomplete") | null;
            /** @enum {string} */
            mark?: "passed" | "failed" | "mixed" | "queued" | "running" | "unavailable";
            failure?: {
                /** @enum {string} */
                stage: "trials" | "review" | "analysis";
                code: string;
                message: string;
                next: string;
            } | null;
            analysis?: {
                /** Format: uuid */
                id: string;
                /** @enum {string} */
                state: "queued" | "preparing" | "running" | "completed" | "error" | "cancelled";
                error: string | null;
                last_success_id: string | null;
                step: ("preparing_input" | "building_image" | "running") | null;
                /** Format: date-time */
                updated_at: string;
            } | null;
            analysis_cancel_requested?: boolean;
            /** Format: uuid */
            org_id: string;
            /** Format: uuid */
            evaluation_id: string;
            /** @enum {string} */
            visibility: "private" | "public";
            config_snapshot: {
                /** @description Human-readable evaluation name. */
                name: string;
                /** @description Assigned by Malm at setup and recorded in .malm/eval.lock.json beside eval.json. Leave it out of eval.json. */
                evaluation_id: string;
                /** @description The product and company being evaluated. Shown in result artifacts. */
                company: {
                    /** @description Stable company identity across its products and evaluations. Example: acme. */
                    id: string;
                    /** @description Official company name, not an evaluation title. Example: Acme, Inc. */
                    name: string;
                    /**
                     * Format: uri
                     * @description Optional public company logo URL. Never include credentials or private URLs.
                     */
                    logo_url?: string;
                    product: {
                        /** @description Stable identity of the real product across evaluations and interfaces. Reuse an existing product ID; do not substitute an evaluation ID or append a version/interface suffix. Example: acme. */
                        id: string;
                        /** @description Official product name only, not the evaluation title, interface or version. Example: Acme Search, not Acme seven research workflows or Acme CLI. */
                        name: string;
                    };
                };
                source?: {
                    /** @constant */
                    kind: "npm";
                    /** @description Published npm package name that provides the interface executable. */
                    package: string;
                    /** @description Exact published npm version, not a tag or range. */
                    version: string;
                } | {
                    /** @constant */
                    kind: "pypi";
                    /** @description Package name on PyPI that provides the interface executable. */
                    package: string;
                    /** @description Exact published Python version, not a range or URL. */
                    version: string;
                } | {
                    /** @constant */
                    kind: "go";
                    /** @description Go module that owns the command package. */
                    module: string;
                    /** @description Go command package to install; it must be the module or belong to it. */
                    package: string;
                    /** @description Exact Go module version, such as v1.2.3 or a full pseudo-version. */
                    version: string;
                } | {
                    /** @constant */
                    kind: "cargo";
                    /** @description Package name published on crates.io. */
                    package: string;
                    /** @description Exact published crate version. */
                    version: string;
                } | {
                    /** @constant */
                    kind: "local";
                    /** @description Path relative to eval.json. For a CLI, a raw 64-bit Linux ELF executable for the sandbox platform; scripts, archives and macOS binaries are rejected. For a plugin, the plugin folder; setup uploads its files. */
                    path: string;
                } | {
                    /** @constant */
                    kind: "package";
                    /** @description Path relative to eval.json of a packed npm package (.tgz) or Python wheel (.whl). CLI and stdio MCP only. */
                    path: string;
                    /** @description Version the package was packed with, recorded as the version under test. */
                    version: string;
                } | {
                    /** @constant */
                    kind: "download";
                    /**
                     * Format: uri
                     * @description HTTPS URL of the executable to download.
                     */
                    url: string;
                    /** @description SHA-256 checksum of the downloaded file. Preparation fails on a mismatch. */
                    sha256: string;
                } | {
                    /** @constant */
                    kind: "git-repository";
                    /**
                     * Format: uri
                     * @description Public HTTPS Git clone URL. Private repositories are not supported.
                     */
                    url: string;
                    /** @description Full 40-character commit ID. Branches and tags are refused. */
                    revision: string;
                    /** @description Folder inside the repository. Defaults to the repository root. */
                    directory?: string;
                    /** @description Files and directories under directory to use. A plugin defaults to the whole directory. */
                    include?: string[];
                    build?: {
                        /** @constant */
                        kind: "node";
                        /** @enum {string} */
                        package_manager: "npm" | "pnpm";
                        script?: string;
                    } | {
                        /** @constant */
                        kind: "python";
                        executable: string;
                    } | {
                        /** @constant */
                        kind: "go";
                        commands: {
                            command: string;
                            args: string[];
                        }[];
                        output: string;
                        executable: string;
                    } | {
                        /** @constant */
                        kind: "rust";
                        commands: {
                            command: string;
                            args: string[];
                        }[];
                        output: string;
                        executable: string;
                    } | {
                        /** @constant */
                        kind: "binary";
                        commands: {
                            command: string;
                            args: string[];
                        }[];
                        output: string;
                        executable: string;
                    };
                } | {
                    /** @constant */
                    kind: "marketplace";
                    /** @description The marketplace that lists the plugin. Claude Code marketplaces are supported. */
                    marketplace: {
                        /** @constant */
                        kind: "claude";
                        /**
                         * Format: uri
                         * @description Public HTTPS Git clone URL of a repository with .claude-plugin/marketplace.json.
                         */
                        url: string;
                        /** @description Full 40-character commit ID of the marketplace. Branches and tags are refused. */
                        revision: string;
                    };
                    /** @description Plugin name as the marketplace lists it. */
                    plugin: string;
                    /** @description Exact plugin version the marketplace lists. Preparation fails on a mismatch. */
                    version: string;
                };
                /** @description Shell commands, or {"script": "setup/x.sh"} files beside eval.json, that install or configure the interface inside every trial sandbox, after Malm installs source and before the agent starts. Run as root with the trial secrets; a non-zero exit stops that trial as a setup failure. A script file runs with bash from a root-only copy of the uploaded inputs, so it can read the files beside it. Never put secret values here. Each command is at most 4096 characters. */
                setup?: (string | {
                    /** @description Path relative to eval.json of a Bash script. Setup uploads it by itself. */
                    script: string;
                })[];
                /** @description What every trial sandbox must offer besides the interface. docker: true installs Docker and starts its daemon before setup, and lets the agent run docker and docker compose without sudo, which gives the agent root inside the sandbox. E2B and SlashInfra sandboxes only. Off by default. */
                environment?: {
                    docker?: boolean;
                };
                interface: {
                    /** @constant */
                    kind: "cli";
                    command: string;
                    /** @description Arguments for an offline, read-only readiness command, such as ["--version"]. Runs as the trial user during preparation, without credentials; on local Docker also without network access. Omit only when the CLI has no supported offline probe. */
                    readiness_args?: string[];
                } | {
                    /** @constant */
                    kind: "mcp-stdio";
                    /** @description Server name the agent uses; MCP calls are attributed to it. */
                    server_name: string;
                    /** @description Executable that starts the local server process. */
                    command: string;
                    /** @description Arguments passed to the server command. */
                    args?: string[];
                } | {
                    /** @constant */
                    kind: "mcp-http";
                    /** @description Server name the agent uses; MCP calls are attributed to it. */
                    server_name: string;
                    /**
                     * Format: uri
                     * @description HTTPS endpoint of the remote MCP server.
                     */
                    url: string;
                    /** @description Optional header authentication for the remote server. */
                    auth?: {
                        /** @description HTTP header that carries the credential, usually Authorization. */
                        header: string;
                        /** @description Environment variable holding the API key. Reference it from env; never store the value here. */
                        key_env: string;
                        /** @description Optional value prepended to the credential, such as "Bearer ". */
                        prefix?: string;
                    };
                } | {
                    /** @constant */
                    kind: "plugin";
                    /**
                     * @description Plugin package format. When omitted, Malm detects it from the package files; set it if detection is ambiguous.
                     * @enum {string}
                     */
                    format?: "claude" | "codex" | "opencode" | "agent-plugins";
                    /** @description OpenCode module entry relative to the plugin root, when the package has no main export. */
                    entry?: string;
                    /** @description Plugin CLI executables to record. Do not select coding-agent or runtime executables. */
                    commands?: string[];
                };
                /** @description Explicit customer-authorized connection check in the prepared sandbox before paid model calls; may call external APIs. Never include secret values. */
                connection_check?: {
                    command: string;
                    args?: string[];
                };
                /** @description Environment values for the evaluation. Use organization secret references for API keys; never store secret values here. Names that change how the sandbox runs are refused: those starting with `MALM_`, `DOCKER_`, `PYTHON`, `LD_`, `DYLD_`, `NPM_CONFIG_`, `PNPM_`, `NODE_`, `GIT_` or `SSL_CERT_`, and exactly `CURL_CA_BUNDLE`, `BASH_ENV`, `ENV`, `PATH`, `HOME`, `SHELL`, `CDPATH`, `ANTHROPIC_BASE_URL` or `OPENAI_BASE_URL`. */
                env?: {
                    [key: string]: {
                        /** @constant */
                        kind: "env";
                        from_env: string;
                    } | {
                        /** @description Name of an organization trial secret whose value this variable receives. Its owner saves it in their browser, on the page malm secrets connect <name> prints. */
                        secret: string;
                        /**
                         * Format: uuid
                         * @description Secret ID pinned by setup. Set together with revision.
                         */
                        id?: string;
                        /** @description Secret revision pinned by setup. Set together with id. */
                        revision?: number;
                    };
                };
                /** @description Who runs the trials, reviews them and analyzes the results. Each agent names its own credential in auth. */
                agents: {
                    /** @description The agents every scenario runs on. Each one is a separate set of trials. */
                    trials: ({
                        /** @constant */
                        harness: "claude";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /**
                         * @description Where the model is served: "anthropic", the default.
                         * @default anthropic
                         * @enum {string}
                         */
                        host: "anthropic";
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "claude-plan";
                        };
                    } | {
                        /** @constant */
                        harness: "codex";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /**
                         * @description Where the model is served: "openai", the default.
                         * @default openai
                         * @enum {string}
                         */
                        host: "openai";
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "chatgpt-plan";
                        };
                    } | {
                        /** @constant */
                        harness: "opencode";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "opencode-go-plan";
                        };
                        /**
                         * @description Where the model is served: "anthropic", "openai", "deepseek", "opencode-go". Leave it out to call the lab's own API, when the lab is one of these.
                         * @enum {string}
                         */
                        host?: "anthropic" | "openai" | "deepseek" | "opencode-go";
                    })[];
                    /** @description The agent, model and credential that review every trial. Leave it out to review each trial with its own agent, model and credential. */
                    reviewer?: {
                        /** @constant */
                        harness: "claude";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /**
                         * @description Where the model is served: "anthropic", the default.
                         * @default anthropic
                         * @enum {string}
                         */
                        host: "anthropic";
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "claude-plan";
                        };
                    } | {
                        /** @constant */
                        harness: "codex";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /**
                         * @description Where the model is served: "openai", the default.
                         * @default openai
                         * @enum {string}
                         */
                        host: "openai";
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "chatgpt-plan";
                        };
                    } | {
                        /** @constant */
                        harness: "opencode";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "opencode-go-plan";
                        };
                        /**
                         * @description Where the model is served: "anthropic", "openai", "deepseek", "opencode-go". Leave it out to call the lab's own API, when the lab is one of these.
                         * @enum {string}
                         */
                        host?: "anthropic" | "openai" | "deepseek" | "opencode-go";
                    };
                    /** @description The agent, model and credential that run the analysis. Leave it out to analyze with the chosen trial agent, model and credential. */
                    analyst?: {
                        /** @constant */
                        harness: "claude";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /**
                         * @description Where the model is served: "anthropic", the default.
                         * @default anthropic
                         * @enum {string}
                         */
                        host: "anthropic";
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "claude-plan";
                        };
                    } | {
                        /** @constant */
                        harness: "codex";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /**
                         * @description Where the model is served: "openai", the default.
                         * @default openai
                         * @enum {string}
                         */
                        host: "openai";
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "chatgpt-plan";
                        };
                    } | {
                        /** @constant */
                        harness: "opencode";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "opencode-go-plan";
                        };
                        /**
                         * @description Where the model is served: "anthropic", "openai", "deepseek", "opencode-go". Leave it out to call the lab's own API, when the lab is one of these.
                         * @enum {string}
                         */
                        host?: "anthropic" | "openai" | "deepseek" | "opencode-go";
                    };
                };
                /**
                 * @description Trial execution settings. repetitions and concurrency default to 1. Every sandbox has an open network; settings.network is rejected.
                 * @default {
                 *       "repetitions": 1,
                 *       "concurrency": 1
                 *     }
                 */
                settings: {
                    /**
                     * @description Times each scenario runs for every agent. Each repetition is a separate trial.
                     * @default 1
                     */
                    repetitions: number;
                    /**
                     * @description Maximum trials that may run at the same time. The server may apply a lower limit. Automatic reviews do not count: the server runs as many more at once per execution, at most 8.
                     * @default 1
                     */
                    concurrency: number;
                };
                scenarios: {
                    id: string;
                    prompt: string;
                    /** @description Post-task AI-reviewed expectations that contribute to scenario verdicts and execution pass rates. A separate reviewer reviews each one against a snapshot of the finished trial. */
                    expectations?: {
                        id: string;
                        text: string;
                    }[];
                    preparation?: {
                        /** @description Relative path to one folder beside eval.json; its contents are copied into the trial working directory before the task. setup.sh and .malm-preparation.sh are reserved at its root. */
                        directory?: string;
                        /** @description Relative path to a Bash script that runs in the trial working directory before the task starts. */
                        script?: string;
                    };
                    requirements?: (({
                        id: string;
                        description?: string;
                        /** @constant */
                        kind: "cli";
                        /** @description At least one observed invocation must match an alternative and satisfy every expectation. */
                        match: {
                            any_of: {
                                /** @description Observed command and leading arguments. */
                                prefix: string[];
                                /** @description Long options that must be present as their own word. The value is not checked, so `--coerce v2` matches `--coerce`. Short aliases such as `-r` never match. */
                                flags?: string[];
                                /** @description Long options that must carry the given value, as `--name value` or `--name=value`. The next word is read as the value. Short aliases such as `-r` never match. */
                                options?: {
                                    [key: string]: string;
                                };
                            }[];
                        };
                        expect: {
                            exit_code?: number;
                            output_contains?: string[];
                            output?: ({
                                /** @constant */
                                kind: "equals";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description Expected JSON value at this path. */
                                value: components["schemas"]["shared_schema1"];
                            } | {
                                /** @constant */
                                kind: "same-as";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description ID of an earlier CLI, MCP or tool requirement. */
                                requirement_id: string;
                                /**
                                 * @description Compare against call arguments or output.
                                 * @enum {string}
                                 */
                                from: "arguments" | "output";
                                /** @description Path into the referenced call argument or output. */
                                from_path: string[];
                            })[];
                        };
                    } | {
                        id: string;
                        description?: string;
                        /** @constant */
                        kind: "mcp";
                        /** @description At least one call matching the tool (or any listed alternative) and specified input fields must satisfy every expectation. */
                        match: {
                            server?: string;
                            tool: string | string[];
                            arguments?: ({
                                /** @constant */
                                kind: "equals";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description Expected JSON value at this path. */
                                value: components["schemas"]["shared_schema1"];
                            } | {
                                /** @constant */
                                kind: "same-as";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description ID of an earlier CLI, MCP or tool requirement. */
                                requirement_id: string;
                                /**
                                 * @description Compare against call arguments or output.
                                 * @enum {string}
                                 */
                                from: "arguments" | "output";
                                /** @description Path into the referenced call argument or output. */
                                from_path: string[];
                            })[];
                        };
                        expect: {
                            success?: boolean;
                            output_contains?: string[];
                            output?: ({
                                /** @constant */
                                kind: "equals";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description Expected JSON value at this path. */
                                value: components["schemas"]["shared_schema1"];
                            } | {
                                /** @constant */
                                kind: "same-as";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description ID of an earlier CLI, MCP or tool requirement. */
                                requirement_id: string;
                                /**
                                 * @description Compare against call arguments or output.
                                 * @enum {string}
                                 */
                                from: "arguments" | "output";
                                /** @description Path into the referenced call argument or output. */
                                from_path: string[];
                            })[];
                        };
                    } | {
                        id: string;
                        description?: string;
                        /** @constant */
                        kind: "tool";
                        match: {
                            tool: string | string[];
                            arguments?: ({
                                /** @constant */
                                kind: "equals";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description Expected JSON value at this path. */
                                value: components["schemas"]["shared_schema1"];
                            } | {
                                /** @constant */
                                kind: "same-as";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description ID of an earlier CLI, MCP or tool requirement. */
                                requirement_id: string;
                                /**
                                 * @description Compare against call arguments or output.
                                 * @enum {string}
                                 */
                                from: "arguments" | "output";
                                /** @description Path into the referenced call argument or output. */
                                from_path: string[];
                            })[];
                        };
                        expect: {
                            success?: boolean;
                            output_contains?: string[];
                            output?: ({
                                /** @constant */
                                kind: "equals";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description Expected JSON value at this path. */
                                value: components["schemas"]["shared_schema1"];
                            } | {
                                /** @constant */
                                kind: "same-as";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description ID of an earlier CLI, MCP or tool requirement. */
                                requirement_id: string;
                                /**
                                 * @description Compare against call arguments or output.
                                 * @enum {string}
                                 */
                                from: "arguments" | "output";
                                /** @description Path into the referenced call argument or output. */
                                from_path: string[];
                            })[];
                        };
                    } | {
                        id: string;
                        description?: string;
                        /** @constant */
                        kind: "file";
                        path: string;
                        expect: {
                            exists?: boolean;
                            nonempty?: boolean;
                            sha256?: string;
                        };
                    } | {
                        id: string;
                        description?: string;
                        /** @constant */
                        kind: "call-limit";
                        /** @description Maximum task-phase calls to the evaluated CLI, MCP or plugin interface. Help calls and retries count; unrelated shell commands and debrief actions do not. A trial with no interface calls fails as product not used. */
                        max_calls: number;
                    } | {
                        id: string;
                        description?: string;
                        /** @constant */
                        kind: "sequence";
                        /** @description Distinct CLI, MCP or tool requirement IDs in expected order. Passing calls must complete before the next starts; unrelated calls and retries are allowed. */
                        steps: string[];
                    }) | {
                        id: string;
                        description?: string;
                        /** @constant */
                        kind: "linear-observation";
                    })[];
                    observation?: {
                        /** @constant */
                        kind: "linear_mtest_update";
                        /** @description Pinned static Secret holding the read-only Linear API token. `malm eval setup` synchronizes it like an environment reference; credential files are not supported. */
                        read_secret: {
                            secret: string;
                            /**
                             * Format: uuid
                             * @description Secret ID pinned by setup. Set together with revision.
                             */
                            id?: string;
                            /** @description Secret revision pinned by setup. Set together with id. */
                            revision?: number;
                        };
                        allocations: {
                            agent_index: number;
                            repetition: number;
                            /** Format: uuid */
                            issue_id: string;
                        }[];
                    };
                }[];
            };
            sealed_config_sha256?: string;
            input_manifest: components["schemas"]["inputReferenceInput"];
            selected_trials: {
                trial_id: string;
                scenario_id: string;
                coding_agent_index: number;
                repetition: number;
                attempt: number;
            }[];
            selection_manifest?: {
                /** @constant */
                protocol: "trial_selection_v1";
                config_sha256: string;
                matrix_size: number;
                count: number;
                ordinals?: number[];
                sha256: string;
            };
            /** @enum {string} */
            status: "queued" | "preparing" | "running" | "finalizing" | "completed" | "failed" | "stopping" | "cancelled" | "unknown";
            work_request: {
                /** Format: uuid */
                request_id: string;
                request_hash: string;
                action_revision: number;
                /** @enum {string} */
                state: "queued" | "assigned" | "started" | "finished" | "failed" | "cancelled";
                requested_by: {
                    /** @enum {string} */
                    kind: "api-key" | "user";
                    id: string;
                };
                /** Format: date-time */
                requested_at: string;
                traceparent?: string;
                /** @constant */
                action: "execute";
            } | {
                /** Format: uuid */
                request_id: string;
                request_hash: string;
                action_revision: number;
                /** @enum {string} */
                state: "queued" | "assigned" | "started" | "finished" | "failed" | "cancelled";
                requested_by: {
                    /** @enum {string} */
                    kind: "api-key" | "user";
                    id: string;
                };
                /** Format: date-time */
                requested_at: string;
                traceparent?: string;
                /** @constant */
                action: "grade";
                baseline: {
                    manifest_sha256: string;
                    checkpoint: {
                        key: string;
                        bytes: number;
                        sha256: string;
                    };
                };
                grading_revisions: {
                    trial_id: string;
                    /** @default 1 */
                    attempt: number;
                    /** Format: uuid */
                    grade_id: string;
                    /** Format: date-time */
                    created_at: string;
                }[];
            } | {
                /** Format: uuid */
                request_id: string;
                request_hash: string;
                action_revision: number;
                /** @enum {string} */
                state: "queued" | "assigned" | "started" | "finished" | "failed" | "cancelled";
                requested_by: {
                    /** @enum {string} */
                    kind: "api-key" | "user";
                    id: string;
                };
                /** Format: date-time */
                requested_at: string;
                traceparent?: string;
                /** @constant */
                action: "render";
                baseline: {
                    manifest_sha256: string;
                    checkpoint: {
                        key: string;
                        bytes: number;
                        sha256: string;
                    };
                };
                grading_revisions: {
                    trial_id: string;
                    /** @default 1 */
                    attempt: number;
                    /** Format: uuid */
                    grade_id: string;
                    /** Format: date-time */
                    created_at: string;
                }[];
            } | {
                /** Format: uuid */
                request_id: string;
                request_hash: string;
                action_revision: number;
                /** @enum {string} */
                state: "queued" | "assigned" | "started" | "finished" | "failed" | "cancelled";
                requested_by: {
                    /** @enum {string} */
                    kind: "api-key" | "user";
                    id: string;
                };
                /** Format: date-time */
                requested_at: string;
                traceparent?: string;
                /** @constant */
                action: "judge";
                baseline: {
                    manifest_sha256: string;
                    checkpoint: {
                        key: string;
                        bytes: number;
                        sha256: string;
                    };
                };
                grading_revisions: {
                    trial_id: string;
                    /** @default 1 */
                    attempt: number;
                    /** Format: uuid */
                    grade_id: string;
                    /** Format: date-time */
                    created_at: string;
                    source_state: {
                        path: string;
                        sha256: string;
                    };
                }[];
            } | {
                /** Format: uuid */
                request_id: string;
                request_hash: string;
                action_revision: number;
                /** @enum {string} */
                state: "queued" | "assigned" | "started" | "finished" | "failed" | "cancelled";
                requested_by: {
                    /** @enum {string} */
                    kind: "api-key" | "user";
                    id: string;
                };
                /** Format: date-time */
                requested_at: string;
                traceparent?: string;
                /** @constant */
                action: "rerun";
                baseline: {
                    manifest_sha256: string;
                    checkpoint: {
                        key: string;
                        bytes: number;
                        sha256: string;
                    };
                };
                rerun_trials: {
                    trial_id: string;
                    scenario_id: string;
                    coding_agent_index: number;
                    repetition: number;
                    attempt: number;
                }[];
            };
            resources: {
                concurrency: number;
                cpu_millis: number;
                memory_mib: number;
                disk_mib: number;
                pids: number;
                timeout_seconds: number;
            };
            worker_id: string | null;
            cancel_requested_at: string | null;
            /** Format: date-time */
            created_at: string;
            /** Format: date-time */
            updated_at: string;
            observation?: {
                /** Format: date-time */
                observed_at: string;
                progress: {
                    /** @enum {string} */
                    stage: "starting" | "building-image" | "completed";
                    /** Format: date-time */
                    started_at: string;
                    /** Format: uuid */
                    request_id: string;
                    /** Format: date-time */
                    observed_at: string;
                } | null;
                uncertainty_reason: ("worker_contact_expired" | "evidence_capture_pending" | "cause_unknown") | null;
                /** @enum {string} */
                capture: "complete" | "pending" | "unavailable";
                capture_issue: ("TRIAL_CHECKPOINT_INCOMPLETE" | "TRIAL_CHECKPOINT_SCOPE_INVALID") | null;
                /** @enum {string} */
                release: "acknowledged" | "released_unverified" | "unverified";
            };
            live?: {
                elapsed_ms: number;
                cells: {
                    scenario_id: string;
                    coding_agent_index: number;
                    trial_id: string;
                    /** @enum {string} */
                    status: "queued" | "running";
                    trials_done: number;
                    trials_total: number;
                }[];
                scenarios: {
                    scenario_id: string;
                    /** @enum {string} */
                    status: "queued" | "running";
                }[];
            };
        };
        executionListInput: {
            items: {
                /** Format: uuid */
                id: string;
                /** Format: uuid */
                evaluation_id: string;
                /** @enum {string} */
                status: "queued" | "preparing" | "running" | "finalizing" | "completed" | "failed" | "stopping" | "cancelled" | "unknown";
                /** @enum {string} */
                visibility: "private" | "public";
                /** Format: date-time */
                created_at: string;
                /** @enum {string} */
                stage: "trials" | "review" | "analysis" | "done";
                verdict: ("passed" | "failed" | "incomplete") | null;
                /** @enum {string} */
                mark: "passed" | "failed" | "mixed" | "queued" | "running" | "unavailable";
                evaluation_name: string;
                product_version: string | null;
                commit: string | null;
                branch: string | null;
                agents: {
                    harness: string;
                    model: string;
                    host: string;
                }[];
                trials_total: number;
                trials_done: number;
                trials_passed: number | null;
                p50_duration_ms?: number | null;
            }[];
            next_cursor: string | null;
        };
        usageInput: {
            trials_this_month: number;
        };
        executionTrendInput: {
            executions: {
                /** Format: uuid */
                id: string;
                /** Format: date-time */
                created_at: string;
                product_version: string | null;
                commit: string | null;
                branch: string | null;
                evaluation_revision: number | null;
                trials_passed: number;
                trials_failed: number;
                trials_total: number;
            }[];
            base_execution_id?: string | null;
            series: {
                scenario_id: string;
                harness: string;
                model: string;
                host: string;
                points: {
                    /** Format: uuid */
                    execution_id: string;
                    passed: number;
                    failed: number;
                    total: number;
                }[];
            }[];
        };
        executionGradeRequestInput: {
            /** Format: uuid */
            request_id: string;
            expected_revision: number;
            baseline_sha256: string;
            trials: {
                trial_id: string;
                /** @default 1 */
                attempt: number;
            }[];
        };
        executionRenderRequestInput: {
            /** Format: uuid */
            request_id: string;
            expected_revision: number;
            baseline_sha256: string;
            trials: {
                trial_id: string;
                /** @default 1 */
                attempt: number;
            }[];
        };
        authOptions: {
            providers: ("google" | "github")[];
            emailCode: boolean;
            billing: boolean;
        };
        apiErrorResponse: {
            error: {
                code: string;
                message: string;
                retryable: boolean;
                request_id: string;
                hint: string;
                details?: {
                    [key: string]: components["schemas"]["shared_schema0"];
                };
            };
        };
        accountIdentity: {
            actor: {
                /** @enum {string} */
                kind: "api-key" | "user";
                id: string;
            };
            organization: {
                /** Format: uuid */
                id: string;
                /** @enum {string} */
                status: "active" | "suspended";
                name?: string;
            };
            /** Format: email */
            email?: string;
            username?: string;
            /** @enum {string} */
            role?: "org:admin" | "org:member";
            /** @enum {string} */
            member_role?: "owner" | "admin" | "member";
        };
        secretList: {
            items: components["schemas"]["secretMetadata"][];
            next_cursor: string | null;
        };
        secretMetadata: {
            destinations: string[];
            /** Format: uuid */
            id: string;
            /** Format: uuid */
            org_id: string;
            name: string;
            /** @enum {string} */
            use: "trial" | "model" | "sandbox" | "plan";
            auth: {
                /** @constant */
                type: "static";
            } | {
                /** @constant */
                type: "oauth2";
                /** Format: uri */
                issuer?: string;
                client_id?: string;
                /** @enum {string} */
                flow: "authorization_code" | "device_code" | "client_credentials";
                /** @default [] */
                scopes: string[];
                /** Format: uri */
                resource?: string;
                /**
                 * @default none
                 * @enum {string}
                 */
                client_auth: "none" | "client_secret_basic" | "client_secret_post";
            };
            revision: number;
            /** @enum {string} */
            status: "active" | "disabled";
            /** @enum {string} */
            check_status: "not_checked" | "authorized" | "reconnect_required" | "unavailable";
            checked_at: string | null;
            /** Format: date-time */
            updated_at: string;
            /** Format: date-time */
            expires_at?: string;
            plan_type?: string;
            /** Format: date-time */
            sign_in_required_since?: string;
        };
        secretCreate: {
            destinations: string[];
            /** Format: uuid */
            id?: string;
            name: string;
            /** @enum {string} */
            use: "trial" | "model" | "sandbox" | "plan";
            auth: {
                /** @constant */
                type: "static";
            } | {
                /** @constant */
                type: "oauth2";
                /** Format: uri */
                issuer?: string;
                client_id?: string;
                /** @enum {string} */
                flow: "authorization_code" | "device_code" | "client_credentials";
                /** @default [] */
                scopes: string[];
                /** Format: uri */
                resource?: string;
                /**
                 * @default none
                 * @enum {string}
                 */
                client_auth: "none" | "client_secret_basic" | "client_secret_post";
            };
            value?: string;
        };
        secretReplace: {
            expected_revision: number;
            value?: string;
        };
        secretChange: {
            expected_revision: number;
        };
        aiProviderList: {
            items: components["schemas"]["aiProvider"][];
            claude_sign_in: boolean;
        };
        aiProvider: {
            /** @enum {string} */
            id: "anthropic" | "openai" | "deepseek" | "opencode-go";
            /** @constant */
            state: "disconnected";
        } | {
            /** @enum {string} */
            id: "anthropic" | "openai" | "deepseek" | "opencode-go";
            /** @enum {string} */
            state: "connected" | "expired";
            /** @enum {string} */
            method: "plan" | "key";
            /** Format: date-time */
            connected_at: string;
            /** Format: date-time */
            expires_at?: string;
            plan_type?: string;
            /** Format: date-time */
            sign_in_required_since?: string;
        };
        planSignInStart: {
            /** @enum {string} */
            plan: "opencode-go-plan" | "chatgpt-plan" | "claude-plan";
        };
        planSignIn: {
            /** Format: uuid */
            id: string;
            user_code: string;
            /** Format: uri */
            verification_uri: string;
            /** Format: date-time */
            expires_at: string;
            interval_seconds: number;
        };
        planSignInStatus: {
            /** @enum {string} */
            plan: "opencode-go-plan" | "chatgpt-plan" | "claude-plan";
            /** @enum {string} */
            status: "pending" | "approved" | "denied" | "expired";
            interval_seconds: number;
        };
        secretOAuthStart: {
            expected_revision: number;
        };
        secretOAuthStartReceipt: {
            /** @enum {string} */
            status: "pending" | "authorized";
            authorization_url?: string;
            /** Format: uri */
            verification_uri?: string;
            user_code?: string;
            /** Format: date-time */
            expires_at?: string;
            interval_seconds?: number;
        };
        sandboxSettings: {
            selection: {
                provider: string;
                secret: string | null;
            };
            providers: {
                /** @enum {string} */
                name: "docker" | "e2b" | "slashinfra" | "modal";
                credentials: {
                    name: string;
                    description: string;
                    createAt: string;
                    shape: string | null;
                    required: boolean;
                }[];
                options: {
                    secretNameMax: number;
                };
                keepsKeyOut: boolean;
                capsLifetime: boolean;
                canFindAndDelete: boolean;
                runLive: string | null;
                ready: boolean;
                secret: string | null;
                blocker: ("secret_missing" | "variables_missing" | "server_key_unavailable") | null;
            }[];
            rejected: boolean;
        };
        sandboxSelect: {
            provider: string;
            secret?: string;
        };
        apiKeyCreate: {
            name: string;
            expires_in_days?: number | null;
        };
        apiKeyCreated: {
            id: string;
            name: string;
            start: string;
            key: string;
            /** Format: date-time */
            created_at: string;
            expires_at: string | null;
        };
        apiKeyList: {
            items: {
                id: string;
                name: string;
                start: string;
                /** Format: date-time */
                created_at: string;
                expires_at: string | null;
                last_used_at: string | null;
                created_by: string | null;
            }[];
            next_cursor: string | null;
        };
        organization: {
            /** Format: uuid */
            id: string;
            /** @enum {string} */
            status: "active" | "suspended";
        };
        evaluationWrite: unknown;
        evaluation: {
            /** Format: uuid */
            id: string;
            /** Format: uuid */
            org_id: string;
            name: string;
            config: {
                /** @description Human-readable evaluation name. */
                name: string;
                /** @description Assigned by Malm at setup and recorded in .malm/eval.lock.json beside eval.json. Leave it out of eval.json. */
                evaluation_id: string;
                /** @description The product and company being evaluated. Shown in result artifacts. */
                company: {
                    /** @description Stable company identity across its products and evaluations. Example: acme. */
                    id: string;
                    /** @description Official company name, not an evaluation title. Example: Acme, Inc. */
                    name: string;
                    /**
                     * Format: uri
                     * @description Optional public company logo URL. Never include credentials or private URLs.
                     */
                    logo_url?: string;
                    product: {
                        /** @description Stable identity of the real product across evaluations and interfaces. Reuse an existing product ID; do not substitute an evaluation ID or append a version/interface suffix. Example: acme. */
                        id: string;
                        /** @description Official product name only, not the evaluation title, interface or version. Example: Acme Search, not Acme seven research workflows or Acme CLI. */
                        name: string;
                    };
                };
                source?: {
                    /** @constant */
                    kind: "npm";
                    /** @description Published npm package name that provides the interface executable. */
                    package: string;
                    /** @description Exact published npm version, not a tag or range. */
                    version: string;
                } | {
                    /** @constant */
                    kind: "pypi";
                    /** @description Package name on PyPI that provides the interface executable. */
                    package: string;
                    /** @description Exact published Python version, not a range or URL. */
                    version: string;
                } | {
                    /** @constant */
                    kind: "go";
                    /** @description Go module that owns the command package. */
                    module: string;
                    /** @description Go command package to install; it must be the module or belong to it. */
                    package: string;
                    /** @description Exact Go module version, such as v1.2.3 or a full pseudo-version. */
                    version: string;
                } | {
                    /** @constant */
                    kind: "cargo";
                    /** @description Package name published on crates.io. */
                    package: string;
                    /** @description Exact published crate version. */
                    version: string;
                } | {
                    /** @constant */
                    kind: "local";
                    /** @description Path relative to eval.json. For a CLI, a raw 64-bit Linux ELF executable for the sandbox platform; scripts, archives and macOS binaries are rejected. For a plugin, the plugin folder; setup uploads its files. */
                    path: string;
                } | {
                    /** @constant */
                    kind: "package";
                    /** @description Path relative to eval.json of a packed npm package (.tgz) or Python wheel (.whl). CLI and stdio MCP only. */
                    path: string;
                    /** @description Version the package was packed with, recorded as the version under test. */
                    version: string;
                } | {
                    /** @constant */
                    kind: "download";
                    /**
                     * Format: uri
                     * @description HTTPS URL of the executable to download.
                     */
                    url: string;
                    /** @description SHA-256 checksum of the downloaded file. Preparation fails on a mismatch. */
                    sha256: string;
                } | {
                    /** @constant */
                    kind: "git-repository";
                    /**
                     * Format: uri
                     * @description Public HTTPS Git clone URL. Private repositories are not supported.
                     */
                    url: string;
                    /** @description Full 40-character commit ID. Branches and tags are refused. */
                    revision: string;
                    /** @description Folder inside the repository. Defaults to the repository root. */
                    directory?: string;
                    /** @description Files and directories under directory to use. A plugin defaults to the whole directory. */
                    include?: string[];
                    build?: {
                        /** @constant */
                        kind: "node";
                        /** @enum {string} */
                        package_manager: "npm" | "pnpm";
                        script?: string;
                    } | {
                        /** @constant */
                        kind: "python";
                        executable: string;
                    } | {
                        /** @constant */
                        kind: "go";
                        commands: {
                            command: string;
                            args: string[];
                        }[];
                        output: string;
                        executable: string;
                    } | {
                        /** @constant */
                        kind: "rust";
                        commands: {
                            command: string;
                            args: string[];
                        }[];
                        output: string;
                        executable: string;
                    } | {
                        /** @constant */
                        kind: "binary";
                        commands: {
                            command: string;
                            args: string[];
                        }[];
                        output: string;
                        executable: string;
                    };
                } | {
                    /** @constant */
                    kind: "marketplace";
                    /** @description The marketplace that lists the plugin. Claude Code marketplaces are supported. */
                    marketplace: {
                        /** @constant */
                        kind: "claude";
                        /**
                         * Format: uri
                         * @description Public HTTPS Git clone URL of a repository with .claude-plugin/marketplace.json.
                         */
                        url: string;
                        /** @description Full 40-character commit ID of the marketplace. Branches and tags are refused. */
                        revision: string;
                    };
                    /** @description Plugin name as the marketplace lists it. */
                    plugin: string;
                    /** @description Exact plugin version the marketplace lists. Preparation fails on a mismatch. */
                    version: string;
                };
                /** @description Shell commands, or {"script": "setup/x.sh"} files beside eval.json, that install or configure the interface inside every trial sandbox, after Malm installs source and before the agent starts. Run as root with the trial secrets; a non-zero exit stops that trial as a setup failure. A script file runs with bash from a root-only copy of the uploaded inputs, so it can read the files beside it. Never put secret values here. Each command is at most 4096 characters. */
                setup?: (string | {
                    /** @description Path relative to eval.json of a Bash script. Setup uploads it by itself. */
                    script: string;
                })[];
                /** @description What every trial sandbox must offer besides the interface. docker: true installs Docker and starts its daemon before setup, and lets the agent run docker and docker compose without sudo, which gives the agent root inside the sandbox. E2B and SlashInfra sandboxes only. Off by default. */
                environment?: {
                    docker?: boolean;
                };
                interface: {
                    /** @constant */
                    kind: "cli";
                    command: string;
                    /** @description Arguments for an offline, read-only readiness command, such as ["--version"]. Runs as the trial user during preparation, without credentials; on local Docker also without network access. Omit only when the CLI has no supported offline probe. */
                    readiness_args?: string[];
                } | {
                    /** @constant */
                    kind: "mcp-stdio";
                    /** @description Server name the agent uses; MCP calls are attributed to it. */
                    server_name: string;
                    /** @description Executable that starts the local server process. */
                    command: string;
                    /** @description Arguments passed to the server command. */
                    args?: string[];
                } | {
                    /** @constant */
                    kind: "mcp-http";
                    /** @description Server name the agent uses; MCP calls are attributed to it. */
                    server_name: string;
                    /**
                     * Format: uri
                     * @description HTTPS endpoint of the remote MCP server.
                     */
                    url: string;
                    /** @description Optional header authentication for the remote server. */
                    auth?: {
                        /** @description HTTP header that carries the credential, usually Authorization. */
                        header: string;
                        /** @description Environment variable holding the API key. Reference it from env; never store the value here. */
                        key_env: string;
                        /** @description Optional value prepended to the credential, such as "Bearer ". */
                        prefix?: string;
                    };
                } | {
                    /** @constant */
                    kind: "plugin";
                    /**
                     * @description Plugin package format. When omitted, Malm detects it from the package files; set it if detection is ambiguous.
                     * @enum {string}
                     */
                    format?: "claude" | "codex" | "opencode" | "agent-plugins";
                    /** @description OpenCode module entry relative to the plugin root, when the package has no main export. */
                    entry?: string;
                    /** @description Plugin CLI executables to record. Do not select coding-agent or runtime executables. */
                    commands?: string[];
                };
                /** @description Explicit customer-authorized connection check in the prepared sandbox before paid model calls; may call external APIs. Never include secret values. */
                connection_check?: {
                    command: string;
                    args?: string[];
                };
                /** @description Environment values for the evaluation. Use organization secret references for API keys; never store secret values here. Names that change how the sandbox runs are refused: those starting with `MALM_`, `DOCKER_`, `PYTHON`, `LD_`, `DYLD_`, `NPM_CONFIG_`, `PNPM_`, `NODE_`, `GIT_` or `SSL_CERT_`, and exactly `CURL_CA_BUNDLE`, `BASH_ENV`, `ENV`, `PATH`, `HOME`, `SHELL`, `CDPATH`, `ANTHROPIC_BASE_URL` or `OPENAI_BASE_URL`. */
                env?: {
                    [key: string]: {
                        /** @constant */
                        kind: "env";
                        from_env: string;
                    } | {
                        /** @description Name of an organization trial secret whose value this variable receives. Its owner saves it in their browser, on the page malm secrets connect <name> prints. */
                        secret: string;
                        /**
                         * Format: uuid
                         * @description Secret ID pinned by setup. Set together with revision.
                         */
                        id?: string;
                        /** @description Secret revision pinned by setup. Set together with id. */
                        revision?: number;
                    };
                };
                /** @description Who runs the trials, reviews them and analyzes the results. Each agent names its own credential in auth. */
                agents: {
                    /** @description The agents every scenario runs on. Each one is a separate set of trials. */
                    trials: ({
                        /** @constant */
                        harness: "claude";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /**
                         * @description Where the model is served: "anthropic", the default.
                         * @default anthropic
                         * @enum {string}
                         */
                        host: "anthropic";
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "claude-plan";
                        };
                    } | {
                        /** @constant */
                        harness: "codex";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /**
                         * @description Where the model is served: "openai", the default.
                         * @default openai
                         * @enum {string}
                         */
                        host: "openai";
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "chatgpt-plan";
                        };
                    } | {
                        /** @constant */
                        harness: "opencode";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "opencode-go-plan";
                        };
                        /** @enum {string} */
                        host: "anthropic" | "openai" | "deepseek" | "opencode-go";
                    })[];
                    /** @description The agent, model and credential that review every trial. Leave it out to review each trial with its own agent, model and credential. */
                    reviewer?: {
                        /** @constant */
                        harness: "claude";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /**
                         * @description Where the model is served: "anthropic", the default.
                         * @default anthropic
                         * @enum {string}
                         */
                        host: "anthropic";
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "claude-plan";
                        };
                    } | {
                        /** @constant */
                        harness: "codex";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /**
                         * @description Where the model is served: "openai", the default.
                         * @default openai
                         * @enum {string}
                         */
                        host: "openai";
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "chatgpt-plan";
                        };
                    } | {
                        /** @constant */
                        harness: "opencode";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "opencode-go-plan";
                        };
                        /** @enum {string} */
                        host: "anthropic" | "openai" | "deepseek" | "opencode-go";
                    };
                    /** @description The agent, model and credential that run the analysis. Leave it out to analyze with the chosen trial agent, model and credential. */
                    analyst?: {
                        /** @constant */
                        harness: "claude";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /**
                         * @description Where the model is served: "anthropic", the default.
                         * @default anthropic
                         * @enum {string}
                         */
                        host: "anthropic";
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "claude-plan";
                        };
                    } | {
                        /** @constant */
                        harness: "codex";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /**
                         * @description Where the model is served: "openai", the default.
                         * @default openai
                         * @enum {string}
                         */
                        host: "openai";
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "chatgpt-plan";
                        };
                    } | {
                        /** @constant */
                        harness: "opencode";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "opencode-go-plan";
                        };
                        /** @enum {string} */
                        host: "anthropic" | "openai" | "deepseek" | "opencode-go";
                    };
                };
                /**
                 * @description Trial execution settings. repetitions and concurrency default to 1. Every sandbox has an open network; settings.network is rejected.
                 * @default {
                 *       "repetitions": 1,
                 *       "concurrency": 1
                 *     }
                 */
                settings: {
                    /**
                     * @description Times each scenario runs for every agent. Each repetition is a separate trial.
                     * @default 1
                     */
                    repetitions: number;
                    /**
                     * @description Maximum trials that may run at the same time. The server may apply a lower limit. Automatic reviews do not count: the server runs as many more at once per execution, at most 8.
                     * @default 1
                     */
                    concurrency: number;
                };
                scenarios: {
                    id: string;
                    prompt: string;
                    /** @description Post-task AI-reviewed expectations that contribute to scenario verdicts and execution pass rates. A separate reviewer reviews each one against a snapshot of the finished trial. */
                    expectations?: {
                        id: string;
                        text: string;
                    }[];
                    preparation?: {
                        /** @description Relative path to one folder beside eval.json; its contents are copied into the trial working directory before the task. setup.sh and .malm-preparation.sh are reserved at its root. */
                        directory?: string;
                        /** @description Relative path to a Bash script that runs in the trial working directory before the task starts. */
                        script?: string;
                    };
                    requirements?: (({
                        id: string;
                        description?: string;
                        /** @constant */
                        kind: "cli";
                        /** @description At least one observed invocation must match an alternative and satisfy every expectation. */
                        match: {
                            any_of: {
                                /** @description Observed command and leading arguments. */
                                prefix: string[];
                                /** @description Long options that must be present as their own word. The value is not checked, so `--coerce v2` matches `--coerce`. Short aliases such as `-r` never match. */
                                flags?: string[];
                                /** @description Long options that must carry the given value, as `--name value` or `--name=value`. The next word is read as the value. Short aliases such as `-r` never match. */
                                options?: {
                                    [key: string]: string;
                                };
                            }[];
                        };
                        expect: {
                            exit_code?: number;
                            output_contains?: string[];
                            output?: ({
                                /** @constant */
                                kind: "equals";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description Expected JSON value at this path. */
                                value: components["schemas"]["shared_schema1"];
                            } | {
                                /** @constant */
                                kind: "same-as";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description ID of an earlier CLI, MCP or tool requirement. */
                                requirement_id: string;
                                /**
                                 * @description Compare against call arguments or output.
                                 * @enum {string}
                                 */
                                from: "arguments" | "output";
                                /** @description Path into the referenced call argument or output. */
                                from_path: string[];
                            })[];
                        };
                    } | {
                        id: string;
                        description?: string;
                        /** @constant */
                        kind: "mcp";
                        /** @description At least one call matching the tool (or any listed alternative) and specified input fields must satisfy every expectation. */
                        match: {
                            server?: string;
                            tool: string | string[];
                            arguments?: ({
                                /** @constant */
                                kind: "equals";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description Expected JSON value at this path. */
                                value: components["schemas"]["shared_schema1"];
                            } | {
                                /** @constant */
                                kind: "same-as";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description ID of an earlier CLI, MCP or tool requirement. */
                                requirement_id: string;
                                /**
                                 * @description Compare against call arguments or output.
                                 * @enum {string}
                                 */
                                from: "arguments" | "output";
                                /** @description Path into the referenced call argument or output. */
                                from_path: string[];
                            })[];
                        };
                        expect: {
                            success?: boolean;
                            output_contains?: string[];
                            output?: ({
                                /** @constant */
                                kind: "equals";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description Expected JSON value at this path. */
                                value: components["schemas"]["shared_schema1"];
                            } | {
                                /** @constant */
                                kind: "same-as";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description ID of an earlier CLI, MCP or tool requirement. */
                                requirement_id: string;
                                /**
                                 * @description Compare against call arguments or output.
                                 * @enum {string}
                                 */
                                from: "arguments" | "output";
                                /** @description Path into the referenced call argument or output. */
                                from_path: string[];
                            })[];
                        };
                    } | {
                        id: string;
                        description?: string;
                        /** @constant */
                        kind: "tool";
                        match: {
                            tool: string | string[];
                            arguments?: ({
                                /** @constant */
                                kind: "equals";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description Expected JSON value at this path. */
                                value: components["schemas"]["shared_schema1"];
                            } | {
                                /** @constant */
                                kind: "same-as";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description ID of an earlier CLI, MCP or tool requirement. */
                                requirement_id: string;
                                /**
                                 * @description Compare against call arguments or output.
                                 * @enum {string}
                                 */
                                from: "arguments" | "output";
                                /** @description Path into the referenced call argument or output. */
                                from_path: string[];
                            })[];
                        };
                        expect: {
                            success?: boolean;
                            output_contains?: string[];
                            output?: ({
                                /** @constant */
                                kind: "equals";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description Expected JSON value at this path. */
                                value: components["schemas"]["shared_schema1"];
                            } | {
                                /** @constant */
                                kind: "same-as";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description ID of an earlier CLI, MCP or tool requirement. */
                                requirement_id: string;
                                /**
                                 * @description Compare against call arguments or output.
                                 * @enum {string}
                                 */
                                from: "arguments" | "output";
                                /** @description Path into the referenced call argument or output. */
                                from_path: string[];
                            })[];
                        };
                    } | {
                        id: string;
                        description?: string;
                        /** @constant */
                        kind: "file";
                        path: string;
                        expect: {
                            exists?: boolean;
                            nonempty?: boolean;
                            sha256?: string;
                        };
                    } | {
                        id: string;
                        description?: string;
                        /** @constant */
                        kind: "call-limit";
                        /** @description Maximum task-phase calls to the evaluated CLI, MCP or plugin interface. Help calls and retries count; unrelated shell commands and debrief actions do not. A trial with no interface calls fails as product not used. */
                        max_calls: number;
                    } | {
                        id: string;
                        description?: string;
                        /** @constant */
                        kind: "sequence";
                        /** @description Distinct CLI, MCP or tool requirement IDs in expected order. Passing calls must complete before the next starts; unrelated calls and retries are allowed. */
                        steps: string[];
                    }) | {
                        id: string;
                        description?: string;
                        /** @constant */
                        kind: "linear-observation";
                    })[];
                    observation?: {
                        /** @constant */
                        kind: "linear_mtest_update";
                        /** @description Pinned static Secret holding the read-only Linear API token. `malm eval setup` synchronizes it like an environment reference; credential files are not supported. */
                        read_secret: {
                            secret: string;
                            /**
                             * Format: uuid
                             * @description Secret ID pinned by setup. Set together with revision.
                             */
                            id?: string;
                            /** @description Secret revision pinned by setup. Set together with id. */
                            revision?: number;
                        };
                        allocations: {
                            agent_index: number;
                            repetition: number;
                            /** Format: uuid */
                            issue_id: string;
                        }[];
                    };
                }[];
            };
            revision: number;
            created_by: {
                /** @enum {string} */
                kind: "api-key" | "user";
                id: string;
            };
            /** Format: date-time */
            created_at: string;
            /** Format: date-time */
            updated_at: string;
        };
        evaluationList: {
            items: {
                /** Format: uuid */
                id: string;
                /** Format: uuid */
                org_id: string;
                name: string;
                revision: number;
                created_by: {
                    /** @enum {string} */
                    kind: "api-key" | "user";
                    id: string;
                };
                /** Format: date-time */
                created_at: string;
                /** Format: date-time */
                updated_at: string;
                scenario_count: number;
                agents: {
                    harness: string;
                    model: string;
                    host: string;
                }[];
                last_execution_status: ("queued" | "preparing" | "running" | "finalizing" | "completed" | "failed" | "stopping" | "cancelled" | "unknown") | null;
                last_execution_verdict: ("passed" | "failed" | "incomplete") | null;
                last_execution_mark: ("passed" | "failed" | "mixed" | "queued" | "running" | "unavailable") | null;
                last_executed_at: string | null;
            }[];
            next_cursor: string | null;
        };
        evaluationUpdate: unknown;
        executionTrialSummary: {
            trial_id: string;
            scenario_id: string;
            coding_agent_index: number;
            repetition: number;
            attempt: number;
            /** @enum {string} */
            status: "queued" | "preparing" | "running" | "finalizing" | "completed" | "failed" | "stopping" | "cancelled" | "unknown";
            is_retained: boolean;
            started_at: string | null;
            finished_at: string | null;
            checkpoint: {
                bytes: number;
                sha256: string;
            } | null;
        };
        executionTrialPage: {
            /** Format: uuid */
            org_id: string;
            /** Format: uuid */
            evaluation_id: string;
            /** Format: uuid */
            execution_id: string;
            items: components["schemas"]["executionTrialSummary"][];
            next_cursor: string | null;
            selection_sha256?: string;
            materialization?: {
                total: number;
                cursor: number;
                complete: boolean;
            };
        };
        trialGradeHistory: {
            /** Format: uuid */
            org_id: string;
            /** Format: uuid */
            evaluation_id: string;
            /** Format: uuid */
            execution_id: string;
            trial_id: string;
            items: components["schemas"]["trialGradeSummary"][];
            next_cursor: number | null;
            attempt: number;
        };
        trialGradeSummary: {
            revision: number;
            /** Format: uuid */
            request_id: string;
            /** Format: uuid */
            grade_id: string;
            baseline_sha256: string | null;
            /** @enum {string} */
            status: "queued" | "preparing" | "running" | "finalizing" | "completed" | "failed" | "stopping" | "cancelled" | "unknown";
            /** Format: date-time */
            created_at: string;
            checkpoint: {
                bytes: number;
                sha256: string;
            } | null;
        };
        trialAttemptHistory: {
            /** Format: uuid */
            org_id: string;
            /** Format: uuid */
            evaluation_id: string;
            /** Format: uuid */
            execution_id: string;
            trial_id: string;
            items: components["schemas"]["trialAttemptSummary"][];
            next_cursor: number | null;
        };
        trialAttemptSummary: {
            attempt: number;
            /** Format: uuid */
            request_id: string;
            /** @enum {string} */
            status: "queued" | "preparing" | "running" | "finalizing" | "completed" | "failed" | "stopping" | "cancelled" | "unknown";
            checkpoint: {
                bytes: number;
                sha256: string;
            } | null;
            /** Format: date-time */
            created_at: string;
            /** Format: date-time */
            updated_at: string;
            released_at: string | null;
        };
        inputReference: {
            key: string;
            sha256: string;
            bytes: number;
            revision: number;
        };
        inputPlanRequest: {
            expected_revision: number;
            files: {
                path: string;
                bytes: number;
                sha256: string;
                /** @constant */
                executable?: true;
            }[];
            /** @constant */
            build?: true;
        };
        inputUploadPlan: {
            /** Format: uuid */
            id: string;
            revision: number;
            /** Format: date-time */
            expires_at: string;
            /** @enum {string} */
            state: "open" | "sealed";
            files: {
                path: string;
                bytes: number;
                sha256: string;
                /** @constant */
                executable?: true;
            }[];
            completed: number[];
            /** @constant */
            build?: true;
        };
        controllerResultPageResponse: {
            checkpoint_sha256: string;
            page: {
                /** Format: uuid */
                org_id: string;
                /** Format: uuid */
                evaluation_id: string;
                /** Format: uuid */
                execution_id: string;
                /** Format: uuid */
                request_id: string;
                /** Format: uuid */
                controller_id: string;
                action_revision: number;
                /** @constant */
                protocol: "controller_result_page_v1";
                selection_sha256: string;
                entries: {
                    trial_id: string;
                    scenario_id: string;
                    coding_agent_index: number;
                    repetition: number;
                    attempt: number;
                    ordinal: number;
                    /** @enum {string} */
                    status: "completed" | "failed" | "cancelled" | "unknown";
                    task_may_have_started: boolean;
                    checkpoint: {
                        key: string;
                        bytes: number;
                        sha256: string;
                    } | null;
                    grading?: {
                        manifest_sha256: string;
                        trial_id: string;
                        attempt: number;
                        grade_sha256: string | null;
                        /** @enum {string} */
                        verdict: "passed" | "failed" | "incomplete";
                    };
                    grading_revision?: {
                        /** Format: uuid */
                        org_id: string;
                        /** Format: uuid */
                        evaluation_id: string;
                        /** Format: uuid */
                        execution_id: string;
                        /** Format: uuid */
                        request_id: string;
                        /** Format: uuid */
                        controller_id: string;
                        action_revision: number;
                        /** @constant */
                        protocol: "controller_saved_trial_head_v1";
                        /** Format: uuid */
                        grade_id: string;
                        trial_id: string;
                        attempt: number;
                        source_sha256: string;
                        checkpoint: {
                            key: string;
                            bytes: number;
                            sha256: string;
                        };
                        grade_sha256: string;
                        /** @enum {string} */
                        verdict: "passed" | "failed" | "incomplete";
                        judge_state?: {
                            path: string;
                            sha256: string;
                        };
                    };
                }[];
                next: {
                    key: string;
                    bytes: number;
                    sha256: string;
                } | null;
            } | null;
        };
        executionVisibilityRequest: {
            /** @enum {string} */
            visibility: "private" | "public";
        };
        executionVisibilityResponse: {
            /** @enum {string} */
            visibility: "private" | "public";
            copy_state: ("pending" | "copied" | "failed") | null;
        };
        executionResultsResponse: {
            /** @constant */
            schema_version: "0.4.0";
            /** Format: date-time */
            generated_at: string;
            evaluation_id: string;
            execution: {
                execution_id: string;
                /** @description The product and company being evaluated. Shown in result artifacts. */
                company: {
                    /** @description Stable company identity across its products and evaluations. Example: acme. */
                    id: string;
                    /** @description Official company name, not an evaluation title. Example: Acme, Inc. */
                    name: string;
                    /**
                     * Format: uri
                     * @description Optional public company logo URL. Never include credentials or private URLs.
                     */
                    logo_url?: string;
                    product: {
                        /** @description Stable identity of the real product across evaluations and interfaces. Reuse an existing product ID; do not substitute an evaluation ID or append a version/interface suffix. Example: acme. */
                        id: string;
                        /** @description Official product name only, not the evaluation title, interface or version. Example: Acme Search, not Acme seven research workflows or Acme CLI. */
                        name: string;
                    };
                };
                /** @enum {string} */
                status: "running" | "completed" | "failed" | "cancelled";
                /** Format: date-time */
                created_at: string;
                finished_at: string | null;
                failure: {
                    code: string;
                    /** @enum {string} */
                    stage: "readiness" | "initialization" | "task-preparation" | "execution" | "finalization";
                    message: string;
                    hint: string;
                } | null;
                finalization_errors: {
                    code: string;
                    /** @enum {string} */
                    stage: "readiness" | "initialization" | "task-preparation" | "execution" | "finalization";
                    message: string;
                    hint: string;
                }[];
                grading_errors: string[];
                /** @enum {string} */
                interface: "cli" | "mcp" | "plugin";
                candidate: {
                    /** @enum {string} */
                    kind: "cli" | "mcp-stdio" | "mcp-http" | "plugin";
                    /** @enum {string} */
                    format?: "claude" | "codex" | "opencode" | "agent-plugins";
                    components?: {
                        /** @constant */
                        kind: "plugin";
                        skills: string[];
                        mcp_servers: string[];
                        extensions: string[];
                    };
                    source?: {
                        /** @constant */
                        kind: "npm";
                        /** @description Published npm package name that provides the interface executable. */
                        package: string;
                        /** @description Exact published npm version, not a tag or range. */
                        version: string;
                    } | {
                        /** @constant */
                        kind: "pypi";
                        /** @description Package name on PyPI that provides the interface executable. */
                        package: string;
                        /** @description Exact published Python version, not a range or URL. */
                        version: string;
                    } | {
                        /** @constant */
                        kind: "go";
                        /** @description Go module that owns the command package. */
                        module: string;
                        /** @description Go command package to install; it must be the module or belong to it. */
                        package: string;
                        /** @description Exact Go module version, such as v1.2.3 or a full pseudo-version. */
                        version: string;
                    } | {
                        /** @constant */
                        kind: "cargo";
                        /** @description Package name published on crates.io. */
                        package: string;
                        /** @description Exact published crate version. */
                        version: string;
                    } | {
                        /** @constant */
                        kind: "local";
                        /** @description Path relative to eval.json. For a CLI, a raw 64-bit Linux ELF executable for the sandbox platform; scripts, archives and macOS binaries are rejected. For a plugin, the plugin folder; setup uploads its files. */
                        path: string;
                    } | {
                        /** @constant */
                        kind: "package";
                        /** @description Path relative to eval.json of a packed npm package (.tgz) or Python wheel (.whl). CLI and stdio MCP only. */
                        path: string;
                        /** @description Version the package was packed with, recorded as the version under test. */
                        version: string;
                    } | {
                        /** @constant */
                        kind: "download";
                        /**
                         * Format: uri
                         * @description HTTPS URL of the executable to download.
                         */
                        url: string;
                        /** @description SHA-256 checksum of the downloaded file. Preparation fails on a mismatch. */
                        sha256: string;
                    } | {
                        /** @constant */
                        kind: "git-repository";
                        /**
                         * Format: uri
                         * @description Public HTTPS Git clone URL. Private repositories are not supported.
                         */
                        url: string;
                        /** @description Full 40-character commit ID. Branches and tags are refused. */
                        revision: string;
                        /** @description Folder inside the repository. Defaults to the repository root. */
                        directory?: string;
                        /** @description Files and directories under directory to use. A plugin defaults to the whole directory. */
                        include?: string[];
                        build?: {
                            /** @constant */
                            kind: "node";
                            /** @enum {string} */
                            package_manager: "npm" | "pnpm";
                            script?: string;
                        } | {
                            /** @constant */
                            kind: "python";
                            executable: string;
                        } | {
                            /** @constant */
                            kind: "go";
                            commands: {
                                command: string;
                                args: string[];
                            }[];
                            output: string;
                            executable: string;
                        } | {
                            /** @constant */
                            kind: "rust";
                            commands: {
                                command: string;
                                args: string[];
                            }[];
                            output: string;
                            executable: string;
                        } | {
                            /** @constant */
                            kind: "binary";
                            commands: {
                                command: string;
                                args: string[];
                            }[];
                            output: string;
                            executable: string;
                        };
                    } | {
                        /** @constant */
                        kind: "marketplace";
                        /** @description The marketplace that lists the plugin. Claude Code marketplaces are supported. */
                        marketplace: {
                            /** @constant */
                            kind: "claude";
                            /**
                             * Format: uri
                             * @description Public HTTPS Git clone URL of a repository with .claude-plugin/marketplace.json.
                             */
                            url: string;
                            /** @description Full 40-character commit ID of the marketplace. Branches and tags are refused. */
                            revision: string;
                        };
                        /** @description Plugin name as the marketplace lists it. */
                        plugin: string;
                        /** @description Exact plugin version the marketplace lists. Preparation fails on a mismatch. */
                        version: string;
                    };
                    name: string;
                    version?: string;
                    sha256?: string;
                    commit?: string;
                };
                summary: {
                    passed: number;
                    failed: number;
                    ungradable: number;
                    errors: number;
                    not_graded: number;
                    total: number;
                    graded: number;
                    pass_rate: number | null;
                    coverage: number | null;
                };
                takeaway?: {
                    text: string;
                    /** @enum {string} */
                    outcome: "passed" | "failed" | "incomplete";
                    trial_ids: string[];
                };
                coding_agents: {
                    /** @enum {string} */
                    coding_agent: "codex" | "claude" | "opencode";
                    model: string;
                    /** @enum {string} */
                    host?: "anthropic" | "openai" | "deepseek" | "opencode-go";
                    /** @enum {string} */
                    auth_method: "api-key" | "chatgpt-plan" | "claude-plan" | "opencode-go-plan";
                    summary: {
                        passed: number;
                        failed: number;
                        ungradable: number;
                        errors: number;
                        not_graded: number;
                        total: number;
                        graded: number;
                        pass_rate: number | null;
                        coverage: number | null;
                    };
                }[];
                scenarios: {
                    id: string;
                    task: string;
                    /** @enum {string} */
                    status: "passed" | "partial" | "failed" | "pending";
                }[];
                trials: {
                    trial_id: string;
                    attempt: number;
                    scenario_id: string;
                    repetition: number;
                    /** @enum {string} */
                    execution_status: "queued" | "running" | "completed" | "failed" | "cancelled" | "not_started";
                    /** Format: date-time */
                    started_at?: string;
                    /** Format: date-time */
                    finished_at?: string;
                    /** @enum {string} */
                    coding_agent: "codex" | "claude" | "opencode";
                    model: string;
                    /** @enum {string} */
                    host?: "anthropic" | "openai" | "deepseek" | "opencode-go";
                    /** @enum {string} */
                    auth_method: "api-key" | "chatgpt-plan" | "claude-plan" | "opencode-go-plan";
                    coding_agent_version?: string;
                    /** @enum {string} */
                    result: "passed" | "failed" | "ungradable" | "error" | "not_graded";
                    /** @enum {string} */
                    grade_status: "available" | "pending" | "unavailable";
                    /** @description A plan usage limit, revoked plan session or unavailable plan model that stopped the agent from producing target evidence. Execution errors stay separate from target failures. */
                    interruption?: {
                        code: string;
                        /** @enum {string} */
                        stage: "readiness" | "initialization" | "task-preparation" | "execution" | "finalization";
                        message: string;
                        hint: string;
                    };
                    judging?: {
                        /** @enum {string} */
                        status: "not_required" | "pending" | "capturing" | "queued" | "running" | "completed" | "error" | "cancelled" | "interrupted" | "unavailable";
                        /** @constant */
                        advisory: false;
                        completed: number;
                        required: number;
                        task_execution_id: string | null;
                        task_finished_at: string | null;
                        evidence_ready_at: string | null;
                        queued_at: string | null;
                        started_at: string | null;
                        finished_at: string | null;
                        message: string | null;
                        /** Format: date-time */
                        claimed_at?: string;
                    };
                    grading?: {
                        /** @constant */
                        policy: "independent-v1";
                        task_execution_id: string | null;
                        task_outcome: ("completed" | "failed" | "cancelled") | null;
                        evidence_sha256: string | null;
                        checks_sha256: string | null;
                    };
                    trace: {
                        /** @constant */
                        status: "available";
                        path: string;
                    } | {
                        /** @constant */
                        status: "unavailable";
                    };
                    findings: {
                        requirement_id: string;
                        /** @enum {string} */
                        verdict: "pass" | "fail" | "ungradable" | "error";
                        explanation: string;
                        details?: {
                            command?: string;
                            evidence?: {
                                text: string;
                                truncated: boolean;
                            };
                            attempt?: {
                                number: number;
                                total: number;
                            };
                            assertions: {
                                description: string;
                                /** @enum {string} */
                                verdict: "passed" | "failed" | "ungradable";
                            }[];
                            trace_step_id?: number;
                            repetitions?: number[];
                        };
                    }[];
                    /** @description Task-phase calls to the interface under test, with or without a call-limit requirement. Unless coverage is complete, confirmed_calls is a lower bound. */
                    interface_calls?: {
                        confirmed_calls: number;
                        /** @enum {string} */
                        coverage: "complete" | "partial" | "unavailable";
                    };
                    reviews: {
                        expectation_id: string;
                        /** @enum {string} */
                        grade: "passed" | "failed" | "ungradable" | "pending" | "error";
                        explanation: string;
                        supporting_interaction: string | null;
                        /** @constant */
                        attribution: "independent_judge";
                        judgment: {
                            /** Format: uuid */
                            judgment_id: string;
                            /** Format: uuid */
                            attempt_id: string;
                            sha256: string;
                        } | null;
                    }[];
                    limitations: string[];
                    feedback: {
                        /** @constant */
                        attribution: "agent_reported";
                        interface_usage: {
                            used: boolean;
                            explanation: string;
                        };
                        friction: {
                            interaction: string;
                            observation: string;
                            impact: string;
                            suggested_improvement: string | null;
                        }[];
                        helpful: {
                            interaction: string;
                            observation: string;
                            benefit: string;
                        }[];
                    } | null;
                    /** Format: date-time */
                    claimed_at?: string;
                    checks?: {
                        id: string;
                        /** @enum {string} */
                        kind: "requirement" | "expectation";
                        description: string | null;
                        /** @enum {string} */
                        verdict: "passed" | "failed" | "ungradable" | "pending";
                        explanation: string | null;
                        details?: {
                            command?: string;
                            evidence?: {
                                text: string;
                                truncated: boolean;
                            };
                            attempt?: {
                                number: number;
                                total: number;
                            };
                            assertions: {
                                description: string;
                                /** @enum {string} */
                                verdict: "passed" | "failed" | "ungradable";
                            }[];
                            trace_step_id?: number;
                            repetitions?: number[];
                        };
                    }[];
                    duration_ms: number | null;
                    facts?: {
                        input_tokens: number | null;
                        cached_tokens: number | null;
                        cache_write_tokens: number | null;
                        output_tokens: number | null;
                        turns: number | null;
                        actions: number | null;
                        duration_ms: number | null;
                        cost_usd: number | null;
                        price: {
                            model: string;
                            input_usd_per_mtok: number;
                            cached_input_usd_per_mtok: number | null;
                            cache_write_usd_per_mtok: number | null;
                            cache_write_1h_usd_per_mtok: number | null;
                            output_usd_per_mtok: number;
                            long_context: {
                                above_input_tokens: number;
                                input_usd_per_mtok: number;
                                cached_input_usd_per_mtok: number | null;
                                cache_write_usd_per_mtok: number | null;
                                cache_write_1h_usd_per_mtok: number | null;
                                output_usd_per_mtok: number;
                            } | null;
                            /** Format: uri */
                            source_url: string;
                            /** Format: date */
                            checked_on: string;
                        }[] | null;
                    };
                    medians?: {
                        cost_usd: number | null;
                        turns: number | null;
                        actions: number | null;
                        duration_ms: number | null;
                    };
                    median_deltas?: {
                        cost_usd: number | null;
                        turns: number | null;
                        actions: number | null;
                        duration_ms: number | null;
                    };
                }[];
                cells: {
                    scenario_id: string;
                    /** @enum {string} */
                    coding_agent: "codex" | "claude" | "opencode";
                    model: string;
                    /** @enum {string} */
                    host?: "anthropic" | "openai" | "deepseek" | "opencode-go";
                    /** @enum {string} */
                    auth_method: "api-key" | "chatgpt-plan" | "claude-plan" | "opencode-go-plan";
                    trials_passed: number;
                    trials_total: number;
                    /** @enum {string} */
                    status: "passed" | "partial" | "failed" | "pending";
                }[];
                p50_duration_ms?: number | null;
            };
            /** @constant */
            report: "report.html";
        };
        /** @description Public, redacted interaction trace for one evaluation trial. */
        executionTraceResponse: {
            /** @constant */
            schema_version: "0.2.0";
            /** Format: date-time */
            generated_at: string;
            evaluation_id: string;
            execution_id: string;
            trial_id: string;
            attempt: number;
            scenario_id: string;
            environment: {
                working_directory: string;
            } | null;
            steps: {
                step_id: number;
                /** Format: date-time */
                timestamp?: string;
                source: string;
                message: {
                    /** @enum {string} */
                    kind: "markdown" | "plain";
                    value: string;
                    truncated: boolean;
                } | null;
                tool_calls: {
                    id: string | null;
                    name: string;
                    label: string;
                    input: {
                        /** @enum {string} */
                        kind: "markdown" | "plain";
                        value: string;
                        truncated: boolean;
                    };
                    outputs: {
                        content: {
                            /** @enum {string} */
                            kind: "markdown" | "plain";
                            value: string;
                            truncated: boolean;
                        } | null;
                    }[];
                }[];
                outputs: {
                    call_id: string | null;
                    content: {
                        /** @enum {string} */
                        kind: "markdown" | "plain";
                        value: string;
                        truncated: boolean;
                    } | null;
                }[];
            }[];
            truncated: boolean;
        };
        analysisStatus: {
            /** Format: uuid */
            id: string;
            /** Format: uuid */
            evaluation_id: string;
            /** Format: uuid */
            execution_id: string;
            /** Format: uuid */
            source_request_id: string;
            source_sha256: string;
            is_source_current: boolean;
            is_settings_current: boolean;
            settings_sha256: string;
            reviewer: {
                /** @enum {string} */
                coding_agent: "codex" | "claude" | "opencode";
                model: string;
                /** @enum {string} */
                host?: "anthropic" | "openai" | "deepseek" | "opencode-go";
                reasoning_effort?: "high" | null;
            };
            /** @enum {string} */
            status: "queued" | "preparing" | "running" | "completed" | "error" | "cancelled";
            /** Format: date-time */
            created_at: string;
            /** Format: date-time */
            updated_at: string;
            finished_at: string | null;
            cancel_requested_at: string | null;
            released_at: string | null;
            message: string | null;
            reused_analysis_id: string | null;
            output: {
                key: string;
                bytes: number;
                sha256: string;
            } | null;
        };
        analysisCheckpoint: {
            /** @constant */
            protocol: "evaluation_analysis_v1";
            /** Format: uuid */
            org_id: string;
            /** Format: uuid */
            evaluation_id: string;
            /** Format: uuid */
            execution_id: string;
            /** Format: uuid */
            analysis_id: string;
            /** Format: uuid */
            source_request_id: string;
            source_sha256: string;
            input_sha256: string;
            settings_sha256: string;
            /** @enum {string} */
            status: "completed" | "error" | "cancelled";
            files: {
                path: string;
                bytes: number;
                sha256: string;
            }[];
        };
        servedModels: {
            hosts: {
                /** @enum {string} */
                host: "anthropic" | "openai" | "deepseek" | "opencode-go";
                listed: boolean;
                models: string[];
            }[];
        };
        executionSelection: {
            trials?: string[];
            build?: {
                /** @constant */
                kind: "npm";
                /** @description Published npm package name that provides the interface executable. */
                package: string;
                /** @description Exact published npm version, not a tag or range. */
                version: string;
            } | {
                /** @constant */
                kind: "pypi";
                /** @description Package name on PyPI that provides the interface executable. */
                package: string;
                /** @description Exact published Python version, not a range or URL. */
                version: string;
            } | {
                /** @constant */
                kind: "mcp-url";
                /** Format: uri */
                url: string;
            } | {
                /** @constant */
                kind: "upload";
                /** Format: uuid */
                upload_id: string;
                /** @description Version the package was packed with, recorded as the version under test. */
                version: string;
            };
        };
        executionSubmission: {
            trials?: string[];
            build?: {
                /** @constant */
                kind: "npm";
                /** @description Published npm package name that provides the interface executable. */
                package: string;
                /** @description Exact published npm version, not a tag or range. */
                version: string;
            } | {
                /** @constant */
                kind: "pypi";
                /** @description Package name on PyPI that provides the interface executable. */
                package: string;
                /** @description Exact published Python version, not a range or URL. */
                version: string;
            } | {
                /** @constant */
                kind: "mcp-url";
                /** Format: uri */
                url: string;
            } | {
                /** @constant */
                kind: "upload";
                /** Format: uuid */
                upload_id: string;
                /** @description Version the package was packed with, recorded as the version under test. */
                version: string;
            };
            /** Format: uuid */
            evaluation_id: string;
            /** Format: uuid */
            request_id: string;
            expected_revision: number;
            input_sha256: string;
            commit?: string;
            branch?: string;
        };
        execution: {
            /** Format: uuid */
            id: string;
            status_detail?: {
                observed_at: string | null;
                /** @enum {string} */
                stage: "queued" | "preparing" | "requested" | "running" | "stopping" | "finalizing" | "completed" | "failed" | "cancelled" | "unknown";
                total: number;
                wait: {
                    /** @enum {string} */
                    code: "awaiting_capture" | "awaiting_release" | "awaiting_receipt";
                    message: string;
                    trials: number;
                } | null;
                /** @default [] */
                trial_failures: {
                    code: string;
                    message: string;
                    next: string;
                    trial_id: string;
                    attempt: number;
                }[];
                /** @default null */
                preparation_failure: {
                    code: string;
                    message: string;
                    next: string;
                } | null;
                /** @default null */
                execution_failure: {
                    code: string;
                    message: string;
                    next: string;
                } | null;
                trials: {
                    queued: number;
                    preparing: number;
                    requested: number;
                    running: number;
                    stopping: number;
                    finalizing: number;
                    completed: number;
                    failed: number;
                    cancelled: number;
                    unknown: number;
                };
                automatic_reviews: {
                    total: number;
                    queued: number;
                    requested: number;
                    verified: number;
                    failed: number;
                    cancelled: number;
                    unknown: number;
                };
                verdicts: {
                    passed: number;
                    failed: number;
                    incomplete: number;
                };
                capture: {
                    complete: number;
                    pending: number;
                    unavailable: number;
                };
                release: {
                    verified: number;
                    pending_receipt: number;
                    not_started: number;
                    unreleased: number;
                    unverified: number;
                    released_unverified: number;
                };
                report: {
                    ready: boolean;
                    status: ("completed" | "failed" | "cancelled" | "unknown") | null;
                };
                timings: {
                    requested_at: string | null;
                    started_at: string | null;
                    captured_at: string | null;
                    released_at: string | null;
                    /** @default null */
                    review_requested_at: string | null;
                    /** @default null */
                    review_started_at: string | null;
                    /** @default null */
                    review_committed_at: string | null;
                };
            };
            /** @enum {string} */
            stage?: "trials" | "review" | "analysis" | "done";
            stages?: {
                trials: {
                    /** @enum {string} */
                    state: "not_started" | "running" | "completed" | "failed" | "cancelled" | "not_run";
                    done: number;
                    total: number;
                    failed: number;
                    reason?: string;
                };
                review: {
                    /** @enum {string} */
                    state: "not_started" | "running" | "completed" | "failed" | "cancelled" | "not_run";
                    done: number;
                    total: number;
                    failed: number;
                    reason?: string;
                };
                analysis: {
                    /** @enum {string} */
                    state: "not_started" | "running" | "completed" | "failed" | "cancelled" | "not_run";
                    done: number;
                    total: number;
                    failed: number;
                    reason?: string;
                };
            };
            verdict?: ("passed" | "failed" | "incomplete") | null;
            /** @enum {string} */
            mark?: "passed" | "failed" | "mixed" | "queued" | "running" | "unavailable";
            failure?: {
                /** @enum {string} */
                stage: "trials" | "review" | "analysis";
                code: string;
                message: string;
                next: string;
            } | null;
            analysis?: {
                /** Format: uuid */
                id: string;
                /** @enum {string} */
                state: "queued" | "preparing" | "running" | "completed" | "error" | "cancelled";
                error: string | null;
                last_success_id: string | null;
                step: ("preparing_input" | "building_image" | "running") | null;
                /** Format: date-time */
                updated_at: string;
            } | null;
            analysis_cancel_requested?: boolean;
            /** Format: uuid */
            org_id: string;
            /** Format: uuid */
            evaluation_id: string;
            /** @enum {string} */
            visibility: "private" | "public";
            config_snapshot: {
                /** @description Human-readable evaluation name. */
                name: string;
                /** @description Assigned by Malm at setup and recorded in .malm/eval.lock.json beside eval.json. Leave it out of eval.json. */
                evaluation_id: string;
                /** @description The product and company being evaluated. Shown in result artifacts. */
                company: {
                    /** @description Stable company identity across its products and evaluations. Example: acme. */
                    id: string;
                    /** @description Official company name, not an evaluation title. Example: Acme, Inc. */
                    name: string;
                    /**
                     * Format: uri
                     * @description Optional public company logo URL. Never include credentials or private URLs.
                     */
                    logo_url?: string;
                    product: {
                        /** @description Stable identity of the real product across evaluations and interfaces. Reuse an existing product ID; do not substitute an evaluation ID or append a version/interface suffix. Example: acme. */
                        id: string;
                        /** @description Official product name only, not the evaluation title, interface or version. Example: Acme Search, not Acme seven research workflows or Acme CLI. */
                        name: string;
                    };
                };
                source?: {
                    /** @constant */
                    kind: "npm";
                    /** @description Published npm package name that provides the interface executable. */
                    package: string;
                    /** @description Exact published npm version, not a tag or range. */
                    version: string;
                } | {
                    /** @constant */
                    kind: "pypi";
                    /** @description Package name on PyPI that provides the interface executable. */
                    package: string;
                    /** @description Exact published Python version, not a range or URL. */
                    version: string;
                } | {
                    /** @constant */
                    kind: "go";
                    /** @description Go module that owns the command package. */
                    module: string;
                    /** @description Go command package to install; it must be the module or belong to it. */
                    package: string;
                    /** @description Exact Go module version, such as v1.2.3 or a full pseudo-version. */
                    version: string;
                } | {
                    /** @constant */
                    kind: "cargo";
                    /** @description Package name published on crates.io. */
                    package: string;
                    /** @description Exact published crate version. */
                    version: string;
                } | {
                    /** @constant */
                    kind: "local";
                    /** @description Path relative to eval.json. For a CLI, a raw 64-bit Linux ELF executable for the sandbox platform; scripts, archives and macOS binaries are rejected. For a plugin, the plugin folder; setup uploads its files. */
                    path: string;
                } | {
                    /** @constant */
                    kind: "package";
                    /** @description Path relative to eval.json of a packed npm package (.tgz) or Python wheel (.whl). CLI and stdio MCP only. */
                    path: string;
                    /** @description Version the package was packed with, recorded as the version under test. */
                    version: string;
                } | {
                    /** @constant */
                    kind: "download";
                    /**
                     * Format: uri
                     * @description HTTPS URL of the executable to download.
                     */
                    url: string;
                    /** @description SHA-256 checksum of the downloaded file. Preparation fails on a mismatch. */
                    sha256: string;
                } | {
                    /** @constant */
                    kind: "git-repository";
                    /**
                     * Format: uri
                     * @description Public HTTPS Git clone URL. Private repositories are not supported.
                     */
                    url: string;
                    /** @description Full 40-character commit ID. Branches and tags are refused. */
                    revision: string;
                    /** @description Folder inside the repository. Defaults to the repository root. */
                    directory?: string;
                    /** @description Files and directories under directory to use. A plugin defaults to the whole directory. */
                    include?: string[];
                    build?: {
                        /** @constant */
                        kind: "node";
                        /** @enum {string} */
                        package_manager: "npm" | "pnpm";
                        script?: string;
                    } | {
                        /** @constant */
                        kind: "python";
                        executable: string;
                    } | {
                        /** @constant */
                        kind: "go";
                        commands: {
                            command: string;
                            args: string[];
                        }[];
                        output: string;
                        executable: string;
                    } | {
                        /** @constant */
                        kind: "rust";
                        commands: {
                            command: string;
                            args: string[];
                        }[];
                        output: string;
                        executable: string;
                    } | {
                        /** @constant */
                        kind: "binary";
                        commands: {
                            command: string;
                            args: string[];
                        }[];
                        output: string;
                        executable: string;
                    };
                } | {
                    /** @constant */
                    kind: "marketplace";
                    /** @description The marketplace that lists the plugin. Claude Code marketplaces are supported. */
                    marketplace: {
                        /** @constant */
                        kind: "claude";
                        /**
                         * Format: uri
                         * @description Public HTTPS Git clone URL of a repository with .claude-plugin/marketplace.json.
                         */
                        url: string;
                        /** @description Full 40-character commit ID of the marketplace. Branches and tags are refused. */
                        revision: string;
                    };
                    /** @description Plugin name as the marketplace lists it. */
                    plugin: string;
                    /** @description Exact plugin version the marketplace lists. Preparation fails on a mismatch. */
                    version: string;
                };
                /** @description Shell commands, or {"script": "setup/x.sh"} files beside eval.json, that install or configure the interface inside every trial sandbox, after Malm installs source and before the agent starts. Run as root with the trial secrets; a non-zero exit stops that trial as a setup failure. A script file runs with bash from a root-only copy of the uploaded inputs, so it can read the files beside it. Never put secret values here. Each command is at most 4096 characters. */
                setup?: (string | {
                    /** @description Path relative to eval.json of a Bash script. Setup uploads it by itself. */
                    script: string;
                })[];
                /** @description What every trial sandbox must offer besides the interface. docker: true installs Docker and starts its daemon before setup, and lets the agent run docker and docker compose without sudo, which gives the agent root inside the sandbox. E2B and SlashInfra sandboxes only. Off by default. */
                environment?: {
                    docker?: boolean;
                };
                interface: {
                    /** @constant */
                    kind: "cli";
                    command: string;
                    /** @description Arguments for an offline, read-only readiness command, such as ["--version"]. Runs as the trial user during preparation, without credentials; on local Docker also without network access. Omit only when the CLI has no supported offline probe. */
                    readiness_args?: string[];
                } | {
                    /** @constant */
                    kind: "mcp-stdio";
                    /** @description Server name the agent uses; MCP calls are attributed to it. */
                    server_name: string;
                    /** @description Executable that starts the local server process. */
                    command: string;
                    /** @description Arguments passed to the server command. */
                    args?: string[];
                } | {
                    /** @constant */
                    kind: "mcp-http";
                    /** @description Server name the agent uses; MCP calls are attributed to it. */
                    server_name: string;
                    /**
                     * Format: uri
                     * @description HTTPS endpoint of the remote MCP server.
                     */
                    url: string;
                    /** @description Optional header authentication for the remote server. */
                    auth?: {
                        /** @description HTTP header that carries the credential, usually Authorization. */
                        header: string;
                        /** @description Environment variable holding the API key. Reference it from env; never store the value here. */
                        key_env: string;
                        /** @description Optional value prepended to the credential, such as "Bearer ". */
                        prefix?: string;
                    };
                } | {
                    /** @constant */
                    kind: "plugin";
                    /**
                     * @description Plugin package format. When omitted, Malm detects it from the package files; set it if detection is ambiguous.
                     * @enum {string}
                     */
                    format?: "claude" | "codex" | "opencode" | "agent-plugins";
                    /** @description OpenCode module entry relative to the plugin root, when the package has no main export. */
                    entry?: string;
                    /** @description Plugin CLI executables to record. Do not select coding-agent or runtime executables. */
                    commands?: string[];
                };
                /** @description Explicit customer-authorized connection check in the prepared sandbox before paid model calls; may call external APIs. Never include secret values. */
                connection_check?: {
                    command: string;
                    args?: string[];
                };
                /** @description Environment values for the evaluation. Use organization secret references for API keys; never store secret values here. Names that change how the sandbox runs are refused: those starting with `MALM_`, `DOCKER_`, `PYTHON`, `LD_`, `DYLD_`, `NPM_CONFIG_`, `PNPM_`, `NODE_`, `GIT_` or `SSL_CERT_`, and exactly `CURL_CA_BUNDLE`, `BASH_ENV`, `ENV`, `PATH`, `HOME`, `SHELL`, `CDPATH`, `ANTHROPIC_BASE_URL` or `OPENAI_BASE_URL`. */
                env?: {
                    [key: string]: {
                        /** @constant */
                        kind: "env";
                        from_env: string;
                    } | {
                        /** @description Name of an organization trial secret whose value this variable receives. Its owner saves it in their browser, on the page malm secrets connect <name> prints. */
                        secret: string;
                        /**
                         * Format: uuid
                         * @description Secret ID pinned by setup. Set together with revision.
                         */
                        id?: string;
                        /** @description Secret revision pinned by setup. Set together with id. */
                        revision?: number;
                    };
                };
                /** @description Who runs the trials, reviews them and analyzes the results. Each agent names its own credential in auth. */
                agents: {
                    /** @description The agents every scenario runs on. Each one is a separate set of trials. */
                    trials: ({
                        /** @constant */
                        harness: "claude";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /**
                         * @description Where the model is served: "anthropic", the default.
                         * @default anthropic
                         * @enum {string}
                         */
                        host: "anthropic";
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "claude-plan";
                        };
                    } | {
                        /** @constant */
                        harness: "codex";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /**
                         * @description Where the model is served: "openai", the default.
                         * @default openai
                         * @enum {string}
                         */
                        host: "openai";
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "chatgpt-plan";
                        };
                    } | {
                        /** @constant */
                        harness: "opencode";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "opencode-go-plan";
                        };
                        /** @enum {string} */
                        host: "anthropic" | "openai" | "deepseek" | "opencode-go";
                    })[];
                    /** @description The agent, model and credential that review every trial. Leave it out to review each trial with its own agent, model and credential. */
                    reviewer?: {
                        /** @constant */
                        harness: "claude";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /**
                         * @description Where the model is served: "anthropic", the default.
                         * @default anthropic
                         * @enum {string}
                         */
                        host: "anthropic";
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "claude-plan";
                        };
                    } | {
                        /** @constant */
                        harness: "codex";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /**
                         * @description Where the model is served: "openai", the default.
                         * @default openai
                         * @enum {string}
                         */
                        host: "openai";
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "chatgpt-plan";
                        };
                    } | {
                        /** @constant */
                        harness: "opencode";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "opencode-go-plan";
                        };
                        /** @enum {string} */
                        host: "anthropic" | "openai" | "deepseek" | "opencode-go";
                    };
                    /** @description The agent, model and credential that run the analysis. Leave it out to analyze with the chosen trial agent, model and credential. */
                    analyst?: {
                        /** @constant */
                        harness: "claude";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /**
                         * @description Where the model is served: "anthropic", the default.
                         * @default anthropic
                         * @enum {string}
                         */
                        host: "anthropic";
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "claude-plan";
                        };
                    } | {
                        /** @constant */
                        harness: "codex";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /**
                         * @description Where the model is served: "openai", the default.
                         * @default openai
                         * @enum {string}
                         */
                        host: "openai";
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "chatgpt-plan";
                        };
                    } | {
                        /** @constant */
                        harness: "opencode";
                        /** @description The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host. */
                        model: string;
                        /** @description How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it. */
                        auth: {
                            /** @constant */
                            kind: "api-key";
                            /** @description The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model. */
                            key_env: string;
                        } | {
                            /** @constant */
                            kind: "opencode-go-plan";
                        };
                        /** @enum {string} */
                        host: "anthropic" | "openai" | "deepseek" | "opencode-go";
                    };
                };
                /**
                 * @description Trial execution settings. repetitions and concurrency default to 1. Every sandbox has an open network; settings.network is rejected.
                 * @default {
                 *       "repetitions": 1,
                 *       "concurrency": 1
                 *     }
                 */
                settings: {
                    /**
                     * @description Times each scenario runs for every agent. Each repetition is a separate trial.
                     * @default 1
                     */
                    repetitions: number;
                    /**
                     * @description Maximum trials that may run at the same time. The server may apply a lower limit. Automatic reviews do not count: the server runs as many more at once per execution, at most 8.
                     * @default 1
                     */
                    concurrency: number;
                };
                scenarios: {
                    id: string;
                    prompt: string;
                    /** @description Post-task AI-reviewed expectations that contribute to scenario verdicts and execution pass rates. A separate reviewer reviews each one against a snapshot of the finished trial. */
                    expectations?: {
                        id: string;
                        text: string;
                    }[];
                    preparation?: {
                        /** @description Relative path to one folder beside eval.json; its contents are copied into the trial working directory before the task. setup.sh and .malm-preparation.sh are reserved at its root. */
                        directory?: string;
                        /** @description Relative path to a Bash script that runs in the trial working directory before the task starts. */
                        script?: string;
                    };
                    requirements?: (({
                        id: string;
                        description?: string;
                        /** @constant */
                        kind: "cli";
                        /** @description At least one observed invocation must match an alternative and satisfy every expectation. */
                        match: {
                            any_of: {
                                /** @description Observed command and leading arguments. */
                                prefix: string[];
                                /** @description Long options that must be present as their own word. The value is not checked, so `--coerce v2` matches `--coerce`. Short aliases such as `-r` never match. */
                                flags?: string[];
                                /** @description Long options that must carry the given value, as `--name value` or `--name=value`. The next word is read as the value. Short aliases such as `-r` never match. */
                                options?: {
                                    [key: string]: string;
                                };
                            }[];
                        };
                        expect: {
                            exit_code?: number;
                            output_contains?: string[];
                            output?: ({
                                /** @constant */
                                kind: "equals";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description Expected JSON value at this path. */
                                value: components["schemas"]["shared_schema1"];
                            } | {
                                /** @constant */
                                kind: "same-as";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description ID of an earlier CLI, MCP or tool requirement. */
                                requirement_id: string;
                                /**
                                 * @description Compare against call arguments or output.
                                 * @enum {string}
                                 */
                                from: "arguments" | "output";
                                /** @description Path into the referenced call argument or output. */
                                from_path: string[];
                            })[];
                        };
                    } | {
                        id: string;
                        description?: string;
                        /** @constant */
                        kind: "mcp";
                        /** @description At least one call matching the tool (or any listed alternative) and specified input fields must satisfy every expectation. */
                        match: {
                            server?: string;
                            tool: string | string[];
                            arguments?: ({
                                /** @constant */
                                kind: "equals";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description Expected JSON value at this path. */
                                value: components["schemas"]["shared_schema1"];
                            } | {
                                /** @constant */
                                kind: "same-as";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description ID of an earlier CLI, MCP or tool requirement. */
                                requirement_id: string;
                                /**
                                 * @description Compare against call arguments or output.
                                 * @enum {string}
                                 */
                                from: "arguments" | "output";
                                /** @description Path into the referenced call argument or output. */
                                from_path: string[];
                            })[];
                        };
                        expect: {
                            success?: boolean;
                            output_contains?: string[];
                            output?: ({
                                /** @constant */
                                kind: "equals";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description Expected JSON value at this path. */
                                value: components["schemas"]["shared_schema1"];
                            } | {
                                /** @constant */
                                kind: "same-as";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description ID of an earlier CLI, MCP or tool requirement. */
                                requirement_id: string;
                                /**
                                 * @description Compare against call arguments or output.
                                 * @enum {string}
                                 */
                                from: "arguments" | "output";
                                /** @description Path into the referenced call argument or output. */
                                from_path: string[];
                            })[];
                        };
                    } | {
                        id: string;
                        description?: string;
                        /** @constant */
                        kind: "tool";
                        match: {
                            tool: string | string[];
                            arguments?: ({
                                /** @constant */
                                kind: "equals";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description Expected JSON value at this path. */
                                value: components["schemas"]["shared_schema1"];
                            } | {
                                /** @constant */
                                kind: "same-as";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description ID of an earlier CLI, MCP or tool requirement. */
                                requirement_id: string;
                                /**
                                 * @description Compare against call arguments or output.
                                 * @enum {string}
                                 */
                                from: "arguments" | "output";
                                /** @description Path into the referenced call argument or output. */
                                from_path: string[];
                            })[];
                        };
                        expect: {
                            success?: boolean;
                            output_contains?: string[];
                            output?: ({
                                /** @constant */
                                kind: "equals";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description Expected JSON value at this path. */
                                value: components["schemas"]["shared_schema1"];
                            } | {
                                /** @constant */
                                kind: "same-as";
                                /** @description Path to the compared value, such as ["status"]. */
                                path: string[];
                                /** @description ID of an earlier CLI, MCP or tool requirement. */
                                requirement_id: string;
                                /**
                                 * @description Compare against call arguments or output.
                                 * @enum {string}
                                 */
                                from: "arguments" | "output";
                                /** @description Path into the referenced call argument or output. */
                                from_path: string[];
                            })[];
                        };
                    } | {
                        id: string;
                        description?: string;
                        /** @constant */
                        kind: "file";
                        path: string;
                        expect: {
                            exists?: boolean;
                            nonempty?: boolean;
                            sha256?: string;
                        };
                    } | {
                        id: string;
                        description?: string;
                        /** @constant */
                        kind: "call-limit";
                        /** @description Maximum task-phase calls to the evaluated CLI, MCP or plugin interface. Help calls and retries count; unrelated shell commands and debrief actions do not. A trial with no interface calls fails as product not used. */
                        max_calls: number;
                    } | {
                        id: string;
                        description?: string;
                        /** @constant */
                        kind: "sequence";
                        /** @description Distinct CLI, MCP or tool requirement IDs in expected order. Passing calls must complete before the next starts; unrelated calls and retries are allowed. */
                        steps: string[];
                    }) | {
                        id: string;
                        description?: string;
                        /** @constant */
                        kind: "linear-observation";
                    })[];
                    observation?: {
                        /** @constant */
                        kind: "linear_mtest_update";
                        /** @description Pinned static Secret holding the read-only Linear API token. `malm eval setup` synchronizes it like an environment reference; credential files are not supported. */
                        read_secret: {
                            secret: string;
                            /**
                             * Format: uuid
                             * @description Secret ID pinned by setup. Set together with revision.
                             */
                            id?: string;
                            /** @description Secret revision pinned by setup. Set together with id. */
                            revision?: number;
                        };
                        allocations: {
                            agent_index: number;
                            repetition: number;
                            /** Format: uuid */
                            issue_id: string;
                        }[];
                    };
                }[];
            };
            sealed_config_sha256?: string;
            input_manifest: components["schemas"]["inputReference"];
            selected_trials: {
                trial_id: string;
                scenario_id: string;
                coding_agent_index: number;
                repetition: number;
                attempt: number;
            }[];
            selection_manifest?: {
                /** @constant */
                protocol: "trial_selection_v1";
                config_sha256: string;
                matrix_size: number;
                count: number;
                ordinals?: number[];
                sha256: string;
            };
            /** @enum {string} */
            status: "queued" | "preparing" | "running" | "finalizing" | "completed" | "failed" | "stopping" | "cancelled" | "unknown";
            work_request: {
                /** Format: uuid */
                request_id: string;
                request_hash: string;
                action_revision: number;
                /** @enum {string} */
                state: "queued" | "assigned" | "started" | "finished" | "failed" | "cancelled";
                requested_by: {
                    /** @enum {string} */
                    kind: "api-key" | "user";
                    id: string;
                };
                /** Format: date-time */
                requested_at: string;
                traceparent?: string;
                /** @constant */
                action: "execute";
            } | {
                /** Format: uuid */
                request_id: string;
                request_hash: string;
                action_revision: number;
                /** @enum {string} */
                state: "queued" | "assigned" | "started" | "finished" | "failed" | "cancelled";
                requested_by: {
                    /** @enum {string} */
                    kind: "api-key" | "user";
                    id: string;
                };
                /** Format: date-time */
                requested_at: string;
                traceparent?: string;
                /** @constant */
                action: "grade";
                baseline: {
                    manifest_sha256: string;
                    checkpoint: {
                        key: string;
                        bytes: number;
                        sha256: string;
                    };
                };
                grading_revisions: {
                    trial_id: string;
                    /** @default 1 */
                    attempt: number;
                    /** Format: uuid */
                    grade_id: string;
                    /** Format: date-time */
                    created_at: string;
                }[];
            } | {
                /** Format: uuid */
                request_id: string;
                request_hash: string;
                action_revision: number;
                /** @enum {string} */
                state: "queued" | "assigned" | "started" | "finished" | "failed" | "cancelled";
                requested_by: {
                    /** @enum {string} */
                    kind: "api-key" | "user";
                    id: string;
                };
                /** Format: date-time */
                requested_at: string;
                traceparent?: string;
                /** @constant */
                action: "render";
                baseline: {
                    manifest_sha256: string;
                    checkpoint: {
                        key: string;
                        bytes: number;
                        sha256: string;
                    };
                };
                grading_revisions: {
                    trial_id: string;
                    /** @default 1 */
                    attempt: number;
                    /** Format: uuid */
                    grade_id: string;
                    /** Format: date-time */
                    created_at: string;
                }[];
            } | {
                /** Format: uuid */
                request_id: string;
                request_hash: string;
                action_revision: number;
                /** @enum {string} */
                state: "queued" | "assigned" | "started" | "finished" | "failed" | "cancelled";
                requested_by: {
                    /** @enum {string} */
                    kind: "api-key" | "user";
                    id: string;
                };
                /** Format: date-time */
                requested_at: string;
                traceparent?: string;
                /** @constant */
                action: "judge";
                baseline: {
                    manifest_sha256: string;
                    checkpoint: {
                        key: string;
                        bytes: number;
                        sha256: string;
                    };
                };
                grading_revisions: {
                    trial_id: string;
                    /** @default 1 */
                    attempt: number;
                    /** Format: uuid */
                    grade_id: string;
                    /** Format: date-time */
                    created_at: string;
                    source_state: {
                        path: string;
                        sha256: string;
                    };
                }[];
            } | {
                /** Format: uuid */
                request_id: string;
                request_hash: string;
                action_revision: number;
                /** @enum {string} */
                state: "queued" | "assigned" | "started" | "finished" | "failed" | "cancelled";
                requested_by: {
                    /** @enum {string} */
                    kind: "api-key" | "user";
                    id: string;
                };
                /** Format: date-time */
                requested_at: string;
                traceparent?: string;
                /** @constant */
                action: "rerun";
                baseline: {
                    manifest_sha256: string;
                    checkpoint: {
                        key: string;
                        bytes: number;
                        sha256: string;
                    };
                };
                rerun_trials: {
                    trial_id: string;
                    scenario_id: string;
                    coding_agent_index: number;
                    repetition: number;
                    attempt: number;
                }[];
            };
            resources: {
                concurrency: number;
                cpu_millis: number;
                memory_mib: number;
                disk_mib: number;
                pids: number;
                timeout_seconds: number;
            };
            worker_id: string | null;
            cancel_requested_at: string | null;
            /** Format: date-time */
            created_at: string;
            /** Format: date-time */
            updated_at: string;
            observation?: {
                /** Format: date-time */
                observed_at: string;
                progress: {
                    /** @enum {string} */
                    stage: "starting" | "building-image" | "completed";
                    /** Format: date-time */
                    started_at: string;
                    /** Format: uuid */
                    request_id: string;
                    /** Format: date-time */
                    observed_at: string;
                } | null;
                uncertainty_reason: ("worker_contact_expired" | "evidence_capture_pending" | "cause_unknown") | null;
                /** @enum {string} */
                capture: "complete" | "pending" | "unavailable";
                capture_issue: ("TRIAL_CHECKPOINT_INCOMPLETE" | "TRIAL_CHECKPOINT_SCOPE_INVALID") | null;
                /** @enum {string} */
                release: "acknowledged" | "released_unverified" | "unverified";
            };
            live?: {
                elapsed_ms: number;
                cells: {
                    scenario_id: string;
                    coding_agent_index: number;
                    trial_id: string;
                    /** @enum {string} */
                    status: "queued" | "running";
                    trials_done: number;
                    trials_total: number;
                }[];
                scenarios: {
                    scenario_id: string;
                    /** @enum {string} */
                    status: "queued" | "running";
                }[];
            };
        };
        executionList: {
            items: {
                /** Format: uuid */
                id: string;
                /** Format: uuid */
                evaluation_id: string;
                /** @enum {string} */
                status: "queued" | "preparing" | "running" | "finalizing" | "completed" | "failed" | "stopping" | "cancelled" | "unknown";
                /** @enum {string} */
                visibility: "private" | "public";
                /** Format: date-time */
                created_at: string;
                /** @enum {string} */
                stage: "trials" | "review" | "analysis" | "done";
                verdict: ("passed" | "failed" | "incomplete") | null;
                /** @enum {string} */
                mark: "passed" | "failed" | "mixed" | "queued" | "running" | "unavailable";
                evaluation_name: string;
                product_version: string | null;
                commit: string | null;
                branch: string | null;
                agents: {
                    harness: string;
                    model: string;
                    host: string;
                }[];
                trials_total: number;
                trials_done: number;
                trials_passed: number | null;
                p50_duration_ms?: number | null;
            }[];
            next_cursor: string | null;
        };
        usage: {
            trials_this_month: number;
        };
        executionTrend: {
            executions: {
                /** Format: uuid */
                id: string;
                /** Format: date-time */
                created_at: string;
                product_version: string | null;
                commit: string | null;
                branch: string | null;
                evaluation_revision: number | null;
                trials_passed: number;
                trials_failed: number;
                trials_total: number;
            }[];
            base_execution_id?: string | null;
            series: {
                scenario_id: string;
                harness: string;
                model: string;
                host: string;
                points: {
                    /** Format: uuid */
                    execution_id: string;
                    passed: number;
                    failed: number;
                    total: number;
                }[];
            }[];
        };
        executionGradeRequest: {
            /** Format: uuid */
            request_id: string;
            expected_revision: number;
            baseline_sha256: string;
            trials: {
                trial_id: string;
                /** @default 1 */
                attempt: number;
            }[];
        };
        executionRenderRequest: {
            /** Format: uuid */
            request_id: string;
            expected_revision: number;
            baseline_sha256: string;
            trials: {
                trial_id: string;
                /** @default 1 */
                attempt: number;
            }[];
        };
        shared_schema0: JsonValue;
        shared_schema1: JsonValue;
    };
    responses: never;
    parameters: never;
    requestBodies: never;
    headers: never;
    pathItems: never;
}
export type $defs = Record<string, never>;
export type operations = Record<string, never>;
