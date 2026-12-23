# Frontend Guidelines

## Structure

Global styling lives in `src/index.css`. Keep feature-specific code under `src/features/<domain>/`. Use PascalCase for React components, camelCase for functions and variables, and kebab-case for route or CSS-oriented filenames where already established.

## Tests and Stories

- Tests live next to the code as `*.test.ts(x)`; stories as `*.stories.tsx`.
- Build `Shop`/`Tag` data with `makeShop`/`makeTag` from `src/test/fixtures.ts` in both tests and stories.
- Render components with `renderWithProviders` / `renderHookWithProviders` from `src/test/render.tsx` (Chakra `Provider`, `Toaster`, isolated SWR cache).
- Mock the API at the network boundary with MSW: `server.use(http.get("/api/v1/...", ...))` using `server` from `src/test/server.ts`. Unhandled requests fail. Do not `vi.mock` app modules.
- Map and Google-dependent components (`map.tsx`, `google-place-finder.tsx`) have no stories.

## API Client and Error Handling

API-facing types must come from `src/generated/api.ts`; do not hand-write copies of request or response shapes.

Use `openapi-fetch` through `src/utils/request.ts`:

- Use `apiClient.GET`, `apiClient.POST`, `apiClient.PUT`, and `apiClient.DELETE` with generated OpenAPI paths.
- Pass request bodies as typed objects, not `JSON.stringify`, and path parameters through `params.path`.
- Convert failed responses with `throwApiError` and network failures with `withApiError`.

Do not reintroduce generic hand-written helpers such as `get<T>("/api/...")`; they lose the endpoint-to-operation type relationship.

API errors are typed by endpoint. Use the generated error body type and its `type` discriminator before deciding whether an error belongs in a field-level form error or a toast/snackbar.

Use the generic `Result<TData, TError>` from `src/utils/result.ts` for non-exception control flow.

Query fetchers may throw `ApiError` because SWR expects thrown errors. Mutation functions should prefer `ApiMutationResult<TData, TErrorBody>` instead of throwing, so endpoint-specific error body and `fieldErrors` types remain available to the caller. Use `ApiErrorBodyFor<TPath, TMethod>` to derive mutation error bodies from generated OpenAPI paths instead of hand-writing endpoint error unions.

For form-capable endpoints:

- If `error.type === "invalid_request"` and `fieldErrors` exists, map `fieldErrors[].field` to the matching input component.
- Otherwise surface the error through `toastApiError`.
- Field names must come from generated unions such as `AddShopField` and `UpdateShopField`.

User-facing error messages are managed in `src/utils/toast.ts`. Do not display backend English messages or raw `JSON.stringify(err)` output to users.

## React and UI

Use React function components and existing local UI components before adding new abstractions. Keep callbacks stable when they are passed to child components or hooks. Use SWR for client-side API data fetching where existing code does.

Use `LoadableButton` when a button action returns a `Promise`. Pass the async function directly to `onClick`; `LoadableButton` automatically enters a loading state until the promise resolves or rejects. Do not duplicate that state with local flags such as `disabled={saving}` or `disabled={savingAll}` unless there is an additional business rule beyond the pending promise.

Japanese UI copy must stay UTF-8. Before finishing frontend text changes, run `npm run check:mojibake`.

## Verification

Node.js 24 is pinned in the root `.mise.toml`; see `web/package.json` for all scripts. Before finishing frontend changes, run from `web/`:

- `npm run check`
- `npm run build`

For API type changes, run `npm run api:generate` from the repository root first.
