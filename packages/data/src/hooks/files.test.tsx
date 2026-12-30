import {
  ApolloClient,
  ApolloLink,
  ApolloProvider,
  InMemoryCache,
  Observable,
} from '@apollo/client';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it } from 'vitest';
import { NOTIFIES_OWN_FAILURES } from '../query';
import { useUserFileMutations } from './files';

it('leaves cancellation and error notifications to the user upload dialog', async () => {
  const controller = new AbortController();
  let handlesOwnFailures: boolean | undefined;
  const link = new ApolloLink(
    (operation) =>
      new Observable((observer) => {
        const context = operation.getContext();
        handlesOwnFailures = context[NOTIFIES_OWN_FAILURES];
        const signal: AbortSignal = context.fetchOptions.signal;
        signal.addEventListener('abort', () => observer.error(signal.reason), { once: true });
      }),
  );
  const client = new ApolloClient({ cache: new InMemoryCache(), link });
  const { result } = renderHook(useUserFileMutations, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <ApolloProvider client={client}>{children}</ApolloProvider>
    ),
  });

  await act(async () => {
    const pending = result.current.create(
      { purpose: 'PROFILE_AVATAR', contentType: 'image/png', size: 512 },
      controller.signal,
    );
    controller.abort();
    await expect(pending).rejects.toMatchObject({ networkError: { name: 'AbortError' } });
  });
  expect(handlesOwnFailures).toBe(true);
});
