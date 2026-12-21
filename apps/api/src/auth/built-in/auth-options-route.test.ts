import Fastify from 'fastify';
import {
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import { expect, test } from 'vitest';
import { authOptionsRoute } from './auth-options-route.ts';

const read = async (builtInAuth: Parameters<typeof authOptionsRoute>[1]) => {
  const app = Fastify().withTypeProvider<ZodTypeProvider>();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  authOptionsRoute(app, builtInAuth);
  const response = await app.inject({ url: '/v1/public/auth-options' });
  await app.close();
  return response.json<unknown>();
};

test('a server with no mail and no providers offers neither', async () => {
  expect(await read({})).toStrictEqual({ providers: [], emailCode: false });
});

test('a server with mail and GitHub offers the email code and GitHub', async () => {
  expect(
    await read({ emailCode: true, social: { providers: ['github'], signUpOpen: true } }),
  ).toStrictEqual({ providers: ['github'], emailCode: true });
});
