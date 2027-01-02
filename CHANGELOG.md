# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.62.0] - 2027-01-02

### Added
- `StreamableManager` option `onConnect`: called once the first connection of a `reconnect` stream is open, before it is read.

### Fixed
- Agent chat: a message sent while the agent works no longer stays shown as queued after the agent took it up. The chat is read again once its first stream connects, polling refetches while a message is queued, and a send response no longer replaces a newer copy of the message.

## [0.61.1] - 2026-12-31

### Fixed
- Agent chat polling refetches the chat when its status changes, and when `updated_at` moves while the chat is awaiting input, so approval cards raised or answered elsewhere show up without a reload (sdk-js#897).

## [0.61.0] - 2026-12-28

Types from api-v1821 (api de0c3b109).

### Added
- API key pause: `ApiKeyDTO.paused_at` and `paused_reason`; `ErrorCode` `api_key_paused` (`ErrorCodeAPIKeyPaused`).
- Engine allocation: `EngineDTO.allocation` (`EngineAllocation`, `AllocationAmount`, `AllocationRoom`, `AllocationSlots`, `AllocationGPUs`, `AllocationSandboxGPUs`, `AllocationNewSandboxes`, `AllocationOthers`; `AllocationUnit`, `AllocationTakes`, `AllocationRefusal`).
- Sandbox disk policy: `EngineCapacity.sandbox_disk` (`SandboxDisk`, `SandboxDiskPolicy`, `SandboxDiskKept`, `SandboxDiskLimit`); `EngineCapability` `sandbox_disk_policy` and `sandbox_prewarm`.
- `StartSandboxRequest.wait_for_start_slot` and `CreateSandboxRequest.wait_for_start_slot`.
- `InternalToolsConfig.sandbox`.
- `SandboxGPUDefault`; `EntitlementResource` `sandbox_gpus`; `NotificationType` `account_deletion`.
- Proxy endpoints: one more route accepts the `projects:read` scope.

### Changed
- `SandboxLimitsDTO.gpu_default` is a required field; code that builds a `SandboxLimitsDTO` literal must set it.

## [0.59.0] - 2026-12-24

Types from api-v1799 (api 677460905); earlier entries below from api-v1769 (api 0339199ab).

### Added
- `internalTools().view(enabled = true)`: sets `view_files` on or off; `all()` and `none()` leave it unset.
- `InternalToolsConfig.view`: turns the agent's view-files tool on or off (api#2988).
- GPU sandboxes: `CreateSandboxRequest.gpu` (`AppGPUResource`); `SandboxDTO.gpu`, `gpu_model` and `price_estimate` (`SandboxPriceEstimate`: `min_price_mc_per_sec`, `max_price_mc_per_sec`); `SandboxLimitsDTO.gpus_per_sandbox` (`SandboxRange`) and `big_disk_max_mib`; `CapacitySandboxGPU`, `EngineCapacity.sandbox_gpus`, `EngineCapacityPolicy.gpu_sandboxes`.
- Sandbox images: `CreateSandboxRequest.image` (`SandboxImage`: `""` default, `"desktop"`).
- Sandbox pause: `SandboxStatus` `pausing`/`paused`/`resuming`, `SandboxDesiredState` `paused`; `SandboxDTO.paused_at`, `pause_expires_at`, `paused_memory_bytes`, `processes_lost_at`, `pause_failed_at`.
- Step-up and passkeys: `StepUpRequiredMeta`, `StepUpResponse`, `VerifySecondFactorRequest`, `PasskeyAssertion`, `PasskeyAssertBeginRequest`, `PasskeyBeginResponse`, `PasskeyRegisterFinishRequest`, `OTPStatusResponse`.
- `ResourceImages.icon`; `EngineCapability` `sandbox_pause`, `sandbox_repause_diff`, `sandbox_gpus`; `RefRouteType` `namespace`; `NotificationType` `trigger_paused`.
- `sandboxes.update(id, data)`: `PATCH /sandboxes/{id}` (`UpdateSandboxRequest`: `idle_timeout_seconds`, `keep_disk`).
- `sandboxes.stop` sends `keep_disk` when given; `StopSandboxOptions` is now `StopSandboxRequest`.
- Web handoff: `WebHandoffRequest`, `WebHandoffResponse`, `WebHandoffRedeemRequest`, `WebHandoffRedeemResponse` (`POST /auth/web-handoff`, `POST /auth/web-handoff/redeem`).
- `ChatDTO.agent_draft_id` and `ChatAgentDTO.agent_draft_id`: the chat's own draft of its agent config.
- `TaskDTO.worker_image`, `TaskDTO.affinity_owner`, `TaskDTO.isolation_key`; `SandboxDTO.image_manifest`; `AppSandbox.runs_user_code`.
- `EngineCapabilityIsolationKey` (`isolation_key`), `ResourceTypeArtifact` (`artifact`), `GraphEdgeTypeRunsOn` (`runs_on`).

### Changed
- `SandboxLimitsDTO.gpus_per_sandbox` is a required field; code that builds a `SandboxLimitsDTO` literal must set it.
- Doc comments: `CreateSandboxRequest.disk_mib` max can be `big_disk_max_mib` (`GET /sandboxes/limits`).
- Doc comments: `InternalToolsConfig.jobs` is on unless set to false; account scopes can be held by the platform's own attested apps.
- Publishing: each release is also published as `@maku-ai/sdk` once that name exists on npm.
- Dev dependencies: eslint 10.17.0, @typescript-eslint/parser 8.76.0, @typescript-eslint/eslint-plugin, rimraf 6.1.5.

## [0.49.0] - 2026-12-07

Types from go/models v0.8.222 (api dev e5bbb7722, api-v1715).

### Added
- `Sandbox` handle: `Sandbox.create/get/list` (`INFERENCE_API_KEY`, or a client passed last); `sb.run(cmd, { cwd, env, timeout, stdin, background })` returns a `Result` (`stdout`, `stderr`, `exitCode`, `ok`, `timedOut`, `check()`), or with `background` a `Process` (`output()`, `kill()`, `wait()`); `sb.files.{read, readText, write, list, delete}`; `stop/start/delete/refresh`; `await using` stops it. `SandboxError` family; `CommandError` carries the `Result`.
- `SandboxesAPI.startExec`, `getExec`, `execOutput`, `killExec` and an exec `stdin` option.
- `sandboxes.stop(id, { force })` and `StopSandboxRequest`: `force` stops the box at once; a plain stop takes no new commands and lets running ones finish (up to 2 minutes).
- Types: agent jobs (`agent_job_id`, `jobs`), chat `last_message` (`ChatLastMessageDTO`), login `fields`, `exchange_grant`, `platform_provided`, `ErrorCodeSSORequired` (`sso_required`), `ErrorCodeVersionNotReviewed` (`version_not_reviewed`).
- `ErrorCodePaymentDeclined` (`payment_declined`, 400): the cardholder's bank declined a saved-card charge; the message carries the bank's reason (api-v1670).
- Agent config and version `vault`: the agent's vault, by id or name.
- `sandboxes.waitExec(runId, { timeoutMs })`: poll a run until it ends; `SandboxesAPI.pollFirstMs` (300) and `pollMaxMs` (2000) set the backoff.
- `SandboxTransferError` (`path`, `run`, `stderr`): an import or export whose command on the box did not exit 0.
- `SandboxFileTransfer.run` and the exec run status `queued`.

### Changed
- Sandboxes no longer rely on the API holding a request open. `exec` starts the run (no `?wait`), polls `GET /execs/{id}` until it ends or `waitSeconds` passes, then reads the last MiB of each stream from `/execs/{id}/output`. `waitSeconds` is any number of seconds above 0 (the 600 cap is gone).
- `importFile`/`exportFile` follow the run the API answers with and resolve once it exits 0; otherwise they throw `SandboxTransferError` with its stderr. Against an API that still answers the finished transfer (no `run`), the result is returned as is; one with neither `run` nor `file` throws. `writeFile` deletes its storage copy only after the import run has ended; `readFile` downloads only after the export run exited 0.
- `Sandbox.run` starts the command and follows it (`Process.wait`), polling with the same backoff.

### Removed
- `CredentialProviderGoogleSA` (`google-sa`): the service-account provider is retired; a GCP login (`CredentialProviderGCP`) replaces it.
- The HTTP client no longer turns a problem body under a 200 into an error (it existed only for held requests).

### Fixed
- `AgentChatProvider`: when its client is replaced, the old client's in-flight polls, sends and retries no longer write into the state shown with the new client or call the API as the old client.

## [0.46.0] - 2026-12-01

Types from go/models v0.8.218 (api dev 2f51ac390, api-v1658).

### Added
- `CredentialHosts`: where a credential's keys are bound; `CredentialConnectRequest.hosts` and `CredentialDTO.hosts`.
- `CredentialConnectRequest.vault_id`: a vault the new login joins.
- `CredentialConnectResponse.scopes`: the scopes the connect URL asks consent for.
- `CredentialDTO.scopes_unconfirmed`: the provider did not say which scopes it granted.
- `CredentialConfigDTO.personal_app`: a member can hold their own app for the provider.
- `ErrorCodeStaffViewAvailable` (`staff_view_available`, 403) and `StaffViewAvailableMeta`.

### Removed
- No types removed.

### Changed
- `agents.getInternalTools` calls `GET /agents/builtin-tools`.
- Dev dependencies: prettier 3.10.1, @typescript-eslint/parser 8.74.0, @types/node 26.6.11.
- More tests.

## [0.45.0] - 2026-11-28

### Added
- Types from go/models v0.8.215 (INF-1404 step 2, INF-1417): `deny_options`, `SecretSendDTO.declared_by_app` and `subject`, `approvals:read`.

## [0.44.1] - 2026-11-27

### Fixed
- `updateSettings`: a chat's `strictness` now follows the settings response; when the response has no `strictness`, it is cleared instead of keeping the old value.

### Changed
- AgentChatProvider's client-swap effect moved to `provider-client-bind.ts` (no behaviour change).
- Dependencies: eventsource 5.1.2 → 5.1.4; svelte (dev) 5.57.2 → 5.58.0.
- More tests (2026-11-26 bot PR triage).

## [0.44.0] - 2026-11-26

### Added
- `ScopeRemotesExecute` (`remotes:execute`): starts commands, terminals and agent sessions on a remote. `remotes:write` implies it except in a list made only of remotes scopes (a daemon's key) (api-v1623).
- `InternalToolsConfig.credentials`: opt-in credentials_search and credentials_ask tools.
- `RemoteSandbox.mount_ns` and `no_mount_ns`.
- `ErrorCodeNothingToInvoice` (`nothing_to_invoice`, 409).

### Changed
- Proxy endpoints (`src/proxy/endpoints.json`): remote exec, terminal and session routes require `remotes:execute` instead of `remotes:write`.

## [0.43.0] - 2026-11-24

### Changed
- **Breaking (server proxy):** with neither `isAuthenticated` nor `allowedEndpoints`, the proxy (`@inferencesh/sdk/proxy` and every adapter, including the default `handlers` and `pageHandler` of `@inferencesh/sdk/proxy/nextjs`) now refuses every request with 401 instead of letting any visitor run any app or agent the API key can run. Pass `isAuthenticated`, or `allowedEndpoints` naming the apps and agents visitors may run, or `allowUnauthorizedRequests: true` to keep the old open behaviour.

## [0.42.0] - 2026-11-23

### Added
- `AgentRequirementsResponse`, `AgentRequirement`, `AgentRequirementSource` with `AgentRequirementStatus` and `AgentRequirementSourceKind`: what an agent needs and whether the caller has it (`GET /agents/{id}/requirements`, api-v1600).
- `CredentialRequirement.mode` (`auto` | `ask`); agent configs and versions carry `credentials` (api-v1599).

### Changed
- `SandboxCredential` is now an alias of `CredentialRequirement`.

## [0.41.5] - 2026-11-21

### Added
- `OAuthAppDTO`: one of a provider's OAuth apps, with `default`, `usual` and `hook_url`; `CredentialConnectRequest.app_credential_id` names the app a connect goes through (api-v1589).

## [0.41.4] - 2026-11-18

### Added
- `InterruptDTO.origin` (`InterruptOrigin`): the sub-agent that asked, on an interrupt shown on an ancestor chat's `pending_interrupts`; run interrupt reason `subagent` (api-v1584).

## [0.41.3] - 2026-11-17

### Added
- `AuthMethodBot` and `AuthMethod.bot`, `AuthMethod.scope_params`: a provider's bot installed in the signed-in workspace (Slack), its scopes and token (api-v1581).

## [0.41.2] - 2026-11-17

### Added
- Team capability `rent_engines` (`TeamCapabilityRentEngines`): renting and extending cloud engines, held by owners and admins (api-v1577).

## [0.41.1] - 2026-11-15

### Removed
- `launch_configuration` and `envs` on `InstanceDTO` (api-v1572): the API no longer returns them.

## [0.41.0] - 2026-11-14

Types regenerated from the API (api-v1567, api-v1568).

### Added
- Team variables (INF-1345): `VariableDTO`, `VariableSetRequest`, `VariableListResponse`, `VarRequirement`; `required_vars` on app versions; requirement type `variable` and setup action `add_variable`.
- `infra` on `CreateSandboxRequest` and `SandboxDTO` (`cloud`, `private`, `private_first`: whose engines a sandbox runs on; `SandboxDTO.infra` is always set).
- `infra` on `ApiAgentRunRequest`, `ChatSettingsRequest` and chat data: where an agent run's app tools run. Empty is cloud.

## [0.40.0] - 2026-11-14

**Breaking:** types regenerated from the API (api-v1551 to api-v1565).

### Removed
- `vault_id` on `CreateSandboxRequest` and on agent versions and agent config: a sandbox's and an agent's inference.sh access is `api_scopes` now (INF-1292). The API refuses `vault_id` on `POST /sandboxes` with a 400.

### Added
- `api_scopes` on `CreateSandboxRequest`, `AgentVersionDTO` and `AgentConfigInput`.
- `CredentialConfigDTO.own_app_scope` and `CredentialAppRequest.scope` (team OAuth apps).

### Changed
- Chat strictness levels that are unset are left out of replies instead of sent as `""`: `ChatSettingsDTO.strictness`, `ChatStrictnessDTO.chat` and `.minimum` are optional. A request with `""` gets a 400; clear a chat's level with `DELETE /chats/{id}/strictness`.

## [0.39.4] - 2026-11-13

### Fixed
- `AgentChatProvider` uses a replaced `client` prop. The chat actions were created once with the first client, so after the client changed (a new API key, another account) sending, uploading, approvals and the stream kept calling the API as the old one. The actions are now rebuilt for the new client, the old client's stream is stopped and the open chat is reopened with the new one. Pass a stable client (`useMemo`): a client created on every render restarts the stream on every render.
- `elicitParams` drops malformed MCP elicitation params and schema parts instead of passing them on.

## [0.39.3] - 2026-11-12

### Changed
- Types regenerated from the API: chat strictness (`ChatStrictness`, `ChatStrictnessDTO`, `ChatSettingsDTO.strictness`, run end reason `content_flagged`), sandbox snapshots kept in object storage, task `start_timeout`.

## [0.39.2] - 2026-11-10

### Added
- Sandboxes: `exec` (waits for the result), `listFiles`, `readFile`, `readTextFile`, `writeFile`, `deleteFile`, `limits`. Files move through file storage (`writeFile` uploads then imports, `readFile` exports then downloads; the storage copy is deleted).

### Changed
- `sandboxes.limits()` follows the entitlement-built DTO: `limits[]` of `ResourceUsage`; `running` and `vcpus` are removed.
- A problem body under a 200 response throws like a refused response.

## [0.39.1] - 2026-11-10

### Changed
- Types regenerated from the API: sandbox limits, image upgrade, snapshots, ports, exec wait, sandbox files, plan limits, engine capacity policy, credential scheme hosts, sandbox idle default (15 minutes); proxy endpoints carry `remotes:write`.

## [0.39.0] - 2026-11-07

**Breaking:** task errors are typed.

### Changed
- `tasks.run()` and `tasks.watch().done` reject with `TaskCancelledError` when the task is cancelled and `TaskFailedError` when it fails, instead of a plain `Error`. Both carry the task as `error.task`. A task cancelled after its app returned a result now ends cancelled with that result as its `output`, so a caller that cancels reads the partial result from `error.task.output`. Messages are unchanged (`task cancelled`, the task's error). `isTaskCancelledError` and `isTaskFailedError` are the type guards.

## [0.38.0] - 2026-10-29

### Changed
- Reading a chat's messages (`fetchMessages`, `fetchMessagesPage`, `fetchChat`, and the stream's resync after a dropped connection) sends `POST /chats/{id}/messages/list` with the limit and cursor in the body. It was `GET /chats/{id}/messages`.

### Added
- The server proxy forwards `POST /chats/{id}/messages/list` (`conversations:read`). It still forwards `GET /chats/{id}/messages` for clients on 0.37.0 and older. A page on this version needs a proxy on this version or newer. `src/proxy/endpoints.json` is regenerated from the API.

## [0.37.0] - 2026-10-29

### Added
- `ChatDTO.origin` (`ChatOrigin`: ui, api, trigger, integration, openai_client, embed, hook, subagent, branch): how the chat came to be. `GET /chats` filters on it. `ChatData.client` names the app a chat was started from (X-Client-Source).

### Changed
- `ChatDTO.origin` is required, so a `ChatDTO` object literal must set it.

## [0.36.2] - 2026-10-28

### Fixed
- Data URI and base64 uploads send `size`. `POST /files` refused them with 400 "size is required". `ResolvedUpload.size` is now always set.

## [0.36.1] - 2026-10-28

### Added
- `ProxyEndpoint.also` and `ProxyManifestEndpoint.also`: scopes a proxied call asks for in part of what it does (filing a chat in a project takes `projects:read`). A key without one is refused that part only. `src/proxy/endpoints.json` is regenerated from the API.

## [0.36.0] - 2026-10-28

### Added
- A client tool handler can return `{ error }`: the call completes as failed and the model reads the error. `submitToolError` sends one directly.
- `ToolResultRequest.error`.

### Changed
- A client tool with no handler, or whose handler throws, now fails its call. It used to complete with the error text as its result.

## [0.35.1] - 2026-10-28

### Added
- `ChatDTO.project_id`: the project a chat is filed in. `ApiAgentRunRequest.project_id` files the chat a run starts in a project.

## [0.35.0] - 2026-10-28

### Breaking
- The builtin hooks are `suggest` and `extract`, not `belt:suggest` and `belt:extract`. `BuiltinHookBeltSuggest` and `BuiltinHookBeltExtract` are now `BuiltinHookSuggest` and `BuiltinHookExtract`; `learningHooks()` writes the new names.

### Added
- `ChatHookEvent.injection_ids`: the injection messages a hook run wrote.

## [0.34.0] - 2026-10-26

### Breaking
- `CursorListRequest.page` and `CursorListResponse.total_items` are gone: lists are cursor-only. Page with `cursor` and `has_more`.

### Added
- `ToolInvocationDTO.action`: the phrase the model wrote for the call ("Fetch unread emails from alice@x.com"). Empty when it left it out.
- `AgentRunDTO.finished_at`: when the run reached a terminal state.
- `ChatRunEvent.duration_ms`: how long the run took, from its start to its end.

### Changed
- Auth scheme scopes (`scopes`, `required_scopes`) are the provider's own scope names; `scope_aliases` are optional shorthand for them.

## [0.33.0] - 2026-10-24

### Breaking
- `AuthResponse.otp_method` is gone: read `otp_methods`, the ordered `SecondFactor[]` (`totp`, `passkey`, `recovery`, `email`) a sign-in may be finished with.

### Added
- The agent reducer applies streamed reasoning as it arrives; before, only text streamed.
- `AgentInfo.model_capabilities`: what the agent's model takes besides text (`image`, `file`, ...), from its core app version.
- `isRunWaiting(run)`. A chat whose run waits on the agent's own wait call (`ChatStatusWaiting`) counts as an open turn, not as one needing a person.
- Generated types: `ChatStatusWaiting`, `ToolInvocationStatusWaiting`, `ChatEventTypeRunFailed`, `ChatEventTypeRunEnded`, `ChatRunEvent`, `RunEndReason`, `SecondFactor`, `InfraRemote`, `ScopeContentWrite`, `ErrorCodeLastAuthenticator`, `InstancePriceHistoryPointDTO`, app capability and remote llm direct mode types.

### Changed
- Proxy endpoints: cancelling a queued message needs `conversations:write` only.

## [0.32.0] - 2026-10-20

### Changed
- `approveTool` and `rejectTool` resolve the call's interrupt (`POST /interrupts/{id}/resolve`), the same answer as every other pause (a wait, a hook gate, a held turn); they no longer post to `/tools/{id}/invoke|reject`. A call that is not awaiting approval rejects with "Tool call … is not awaiting approval".
- `resolveInterrupt` (agent actions and `AgentsAPI`) takes an optional `reason`, sent with a deny as `data.reason`.

## [0.31.0] - 2026-10-19

### Added
- `pendingWait(interrupts)` and `PendingWait`: the wait a run is paused on by its agent's wait tool (`InterruptReasonWait`), with when it ends and the agent's note.
- Generated types: `InternalToolsConfig.wait`, `AgentTool.approval_timeout` (seconds a call waits for approval before it is refused), `InterruptReasonWait`.

## [0.30.0] - 2026-10-18

### Removed
- `credentialId` on `httpTool().auth()` and `mcpTool()`, and the positional `mcpTool(name, credentialId, toolName)`: a tool no longer pins a connection. Credential-auth HTTP tools and MCP tools always sign in with the caller's own login to the provider at run time; `mcpTool(name, { server, toolName })` requires `server` (INF-1012). Generated types: `ToolAuthConfig`, `MCPToolConfig` and `MCPToolConfigDTO` lose `credential_id`.

## [0.29.0] - 2026-10-17

### Removed
- `CredentialConfigDTO.provider_info` is gone: read `company` (INF-1079). The API stopped sending it in api-v1313.

### Changed
- `CredentialConfigDTO.auth_scheme_id` is `auth_provider_id`, matching the API (INF-1079).
- Generated types follow the API: engine release targets (`client.engines.updateBinary` takes a release target, `releases()` lists channel heads), `EngineDTO.capabilities` (`EngineCapability`, `EngineCapabilities`), `ChatMessageDTO.compaction_meta`.

### Fixed
- Partial chat and run stream updates merge instead of replacing, and streamed text never blinks back to an older copy.
- A read that got no response is sent again, twice.

## [0.28.0] - 2026-10-15

### Changed
- Types regenerated for the credentials vocabulary (INF-1079): `AuthSchemeDTO`, `AuthSchemeCreateRequest`, `AuthSchemeUpdateRequest`, `AuthSchemeHooksDTO`, `AuthSchemeSeedResult` are now `AuthProviderDTO`, `AuthProviderCreateRequest`, `AuthProviderUpdateRequest`, `AuthProviderHooksDTO`, `AuthProviderSeedResult`; `AuthSchemeSpec` and its `AuthScheme*` enums are `AuthMethod` and `AuthMethod*`; `ProviderDTO`, `ProviderSeed`, `ProviderSummary`, `ProviderTreeDTO`, `ProviderUpsertRequest`, `ProviderCategory`, `ProviderStatus` are `Company*`. `CredentialConfigDTO.company` is the company (`provider_info` still carries the same value, deprecated). Wire formats are unchanged.
- `pollUntilIdle` rejects once and stops polling when the run fails; `sendMessage({ stream: false })` no longer hangs forever (99075b7).
- Test mocks tidied (70cce44); dependabot overrides and `allowBuilds` in the pnpm workspace (75be627, 54b7ce1).

## [0.27.0] - 2026-10-13

### Changed

- `client.agent(...).sendMessage(text, { files })` sends the files as `MessageInput.attachments` (FileRefs with filename and content type) instead of the deprecated `images` / `files` URI lists.
- A `tool(...).handler()` handler may return `{ result, attachments }` (`ClientToolResult`, now exported from the package root) like a `clientToolHandlers` handler: the result text plus files uploaded with `client.files.upload`.

### Added

- Generated types follow the API: `MCPServerDTO.connection` (`ConnectionInfo` with `MCPConnectionFacts`); `connection_status` is deprecated.

## [0.26.2] - 2026-10-13

Added: `mcpTool(name, { server, toolName, credentialId? })` names the MCP server by its slug (the API's model: a server declares the provider it signs in through); `credentialId` pins one connection. The old `mcpTool(name, credentialId, toolName)` still works (deprecated): the API saves such a tool with the server the connection's provider is declared by. `MCPServerUpdateBody` gains `credentials`; its `auth_type`, `oauth_client_id` and `oauth_secret_key` are no longer read by the API (the provider's OAuth app is set through `PUT /credentials/{slug}/app`). Generated types: `MCPToolConfig.server`; `MCPServerDTO.oauth_client_id`, `CredentialProviderMCP` and `CredentialTypeMCP` are gone from the API.

### Changed

- Generated types follow the API: `MCPToolConfig` is `{ server, tool_name, credential_id? }`; `MCPServerDTO` loses `oauth_client_id`; `CredentialProviderMCP` and `CredentialTypeMCP` are gone (a credential of an MCP provider has type `oauth` or `api_key` and the provider slug the server declares in `credential_slug`).

## [0.26.1] - 2026-10-12

### Added

- Generated types follow the API: `AuthSchemeSpec` gains `resource`, `issuer`, `authorization_response_iss_parameter_supported`, `callback` and `profile`, and `AuthSchemeClientAuth` adds `"none"`.

## [0.26.0] - 2026-10-12

Breaking (types only, following the API's credential model): `CredentialRequirement.provider` is now a `ProviderSeed` object (`{ name?, website? }`) instead of a string, and the requirement's `name`, `website` and `key` fields moved into it. Requirements are keyed by slug.

### Added

- Generated types for the credential model: `ProviderSeed`, `ProviderSummary`, `ConnectTokens`, `SecretField`, `CredentialRequirements`, and the auth scheme vocabulary (`AuthSchemeKind`, `AuthSchemeFlow`, `AuthSchemeAPIKeyIn`, `AuthSchemeHTTPScheme`, `AuthSchemeClientAuth`), plus `provider_info` and MCP credentials on the DTOs.

## [0.25.0] - 2026-10-12

### Added

- Generated types follow the API: device authorization records the starting device and proximity (`DeviceAuthCodeInfo.device` with `client`, `client_version`, `proximity`, `scopes`), `DeviceAuthStatusSlowDown` and the poll `interval`, the `code_confirmation_required` and `invalid_scope` error codes, and `cached_tokens` / `cache_write_tokens` on LLM usage and text meta items.

## [0.24.0] - 2026-10-11

### Added

- Client tools can return files. A `ClientToolHandlerFn` may return `{ result: string; attachments?: FileRef[] }` (new `ClientToolResult` type) besides a string; the files are uploaded first with POST /files (`client.files.upload`, the chat's `uploadFile`) and sent as `attachments` with the result. Images reach the model as image input when it supports images. `submitToolResult` (agent api, `Agent`, `AgentsAPI`, the React chat actions) takes optional `attachments`, sent only when non-empty. `ToolResultRequest.attachments` is added by hand to the generated types until the next `make types` picks it up from the API. String returns work as before.

## [0.23.0] - 2026-10-11

### Changed

- Generated types follow the API: `MessageInput` (what an agent run takes), `ContextField.in_prompt`, `ApiAgentRunRequest` takes `agent_id`/`agent_version_id` and no `channel_context`; `CreateAgentMessageRequest` is gone. Per-function `credentials` and annotations on `AppFunction`, and `DeployWarning` on `AppVersionDTO` (INF-1053). `ScopesResponse.account_groups`. Agent events for subagent ids, context, limits and account.
- Dev dependency lockfile refreshed for security advisories (handlebars, devalue, sharp). Nothing shipped in the package changes.

### Deprecated

- `SendMessageOptions.channel_context`. The API no longer reads a channel context from an agent run request; a chat's routing comes from the server's own channel receivers. The option is still accepted and is not sent. Chats still return `channel_context`.

### Added

- `StreamableManager` reconnects on opt-in: `reconnect: true | { maxAttempts, baseDelayMs, maxDelayMs, idleTimeoutMs }` (defaults 10, 1000, 30000, 30000). A failed stream is retried with jittered exponential backoff; any line received, heartbeats included, resets the failure count; a stream silent for `idleTimeoutMs` is reconnected; in a browser, `online` or the tab becoming visible retries at once. A 4xx other than 408/429 is not retried. `onRetry(error, attempt, delayMs)` reports each scheduled retry; `onReconnect(attempt)` runs after a retry connects and before the new stream is read, so the caller can fetch what it missed. With `reconnect`, `onError` fires only when the manager gives up. `StreamReconnectOptions` is exported. Without the option nothing changes.

### Fixed

- The React chat (`AgentChatProvider`) no longer stays busy after a network blip mid-turn (Chromium `ERR_NETWORK_CHANGED`, "Stream error: TypeError: network error"). The chat stream reconnects; each reconnect refetches the chat and its messages, so a turn that finished while disconnected ends and `onTurnEnd` fires. `connectionStatus` is `'connecting'` while it waits to retry and `'error'` (with `error` set) once it gives up. Whenever the stream ends on its own and the chat is still busy, the chat is polled until idle. A stop, reset or chat switch during a pending retry leaves the new state alone.
- `Agent.sendMessage`/`startStreaming` and `tasks.run`/`watch` in streaming mode survive a network error: the stream reconnects and refetches the chat (with its messages) or the task, so the wait settles when it finished meanwhile. A 4xx refusal still rejects at once; other errors reject once the stream stops retrying.

- The package loads in plain Node (no bundler). 0.22.1's dist used extensionless relative imports, so `import("@inferencesh/sdk")` and every subpath except `proxy` and `internal/upload` failed with ERR_MODULE_NOT_FOUND. The build now uses NodeNext resolution with `.js` import specifiers, and `@inferencesh/sdk/proxy/nextjs` imports `next/server.js`. `require()` of every subpath works on Node >=22.12. CI and publish load each export of the packed tarball (`pnpm run check:exports`).

## [0.22.1] - 2026-10-10

### Fixed

- `sendMessage` sends its attachments: it posted only the text after uploading the files, so attachments never reached the agent. It now posts the file refs as `attachments` on POST /chats/{id}/messages. Needs api-v1227+; an older API ignores the field.

## [0.22.0] - 2026-10-10

Breaking: the server proxy forwards only app runs and agent chats and refuses every other API call with 403 (see Security); `update()` on projects, knowledge, skills, chats, engines and teams sends PATCH and needs an API that answers PATCH (see Changed); the Next.js proxy handler has no `PUT`.

### Added

- Server proxy options (`@inferencesh/sdk/proxy` and every adapter): `allowedEndpoints` (`namespace/name` globs, e.g. `"ana/helper"`, `"ana/*"`) limits which apps and agents visitors may run; `isAuthenticated(request)` decides per request whether the API key may be used (401 otherwise) and receives the framework's request; `allowUnauthorizedRequests` (default `true`) set to `false` refuses every request unless `isAuthenticated` is given. `@inferencesh/sdk/proxy/nextjs` gains `createHandler(options)` (App Router) and `createPageHandler(options)` (Page Router); `handlers` and `pageHandler` are those with the default options. `PROXY_ENDPOINTS` lists what the proxy forwards. `apiUrl` (default `https://api.inference.sh`) names the API the frontend's client calls; `maxUploadBytes` (default 100 MiB) caps a file uploaded through the proxy.
- Server proxy: `endpoints` forwards a subset of `PROXY_ENDPOINTS`, built with `pickProxyEndpoint("POST /chats/{id}/messages", { onlyFields, validate })`, which can narrow an entry (fewer body fields, an extra body check) but never widen it; `matchProxyEndpoint(method, path)` finds the entry a request takes. `exactRefs: true` matches `allowedEndpoints` entries against the whole ref, version included ("ana/helper@v2" lets only that version through). `isLoopbackHost` / `isHttpsOrLoopback` export the proxy's https-or-loopback rule.
- Server proxy: `PROXY_ENDPOINTS` is built from the API's proxy manifest (`src/proxy/endpoints.json`, generated by go/api from its route table for the run-only preset and copied by its `make types`), exported as `PROXY_MANIFEST`. Each entry gains `route` ("POST /chats/{id}/messages") and `scopes` (what the site's key must hold for it); `PROXY_ENDPOINT_RULES` holds the proxy's own body checks by route. `pickProxyEndpoint` takes the manifest route, any placeholder names.
- `AppsAPI.patch(appId, AppPatchBody)`: PATCH /apps/{id}, changes the app's copy fields sent and keeps the others. `update()` stays POST, since it also edits the version in place.
- `ChatsAPI.updateSettings()` (POST /chats/{id}/settings: name, visibility, tool approval, hooks, memory), `FlowsAPI.patch()` (PATCH /flows/{id}, only the fields sent) and `FlowsAPI.saveViewport()` (POST /flows/{id}/viewport). `HttpClient` takes `'patch'`.
- Write body types (`AgentUpdateBody`, `AppUpdateBody`, `ChatUpdateBody`, `EngineUpdateBody`, `FlowUpdateBody`, `FlowPatchBody`, `FlowViewportBody`, `ProjectWriteBody`, `KnowledgeUpdateBody`, `TeamUpdateBody`, `MCPServerUpdateBody`) name the fields each route writes. The update methods take them in place of `Partial<DTO>`: a loaded DTO spread into the call still type-checks; an explicit field the route drops does not.
- `ApiKeysAPI.create()` takes the generated `CreateApiKeyRequest`, so `scope` (personal or workspace key) and `expires_at` type-check. Existing `{ name, scopes }` calls are unchanged.
- `ProxyAdapter` takes an optional `signal` that the proxy passes to the upstream fetch.
- Types: `ScopeRefusedMeta` (`required_scope`, the meta of an `insufficient_scope` or `admin_scopes_not_approved` error), `ErrorCodeAdminScopesNotApproved` and the other admin session error codes, `AgentVersionDTO.visitor_reads` (the scope groups a publication of the agent answers), `ScopesResponse.account_scopes` and `login_preset`, `AppSandbox` on `AppVersionDTO`.

### Changed

- `update()` on `ProjectsAPI`, `KnowledgeAPI`, `SkillsAPI`, `ChatsAPI`, `EnginesAPI` and `TeamsAPI` sends PATCH instead of POST: a field left out of the body keeps its value. With POST the API wrote every field left out as empty. Needs an API that answers PATCH on these routes; an older API answers 405.
- `@inferencesh/sdk/proxy/nextjs` `createHandler()` (and `handlers`) return `{ GET, POST }`: the `PUT` handler is gone, since the proxy forwards no PUT call and answered every one with 403. Drop `PUT` from `export const { GET, POST, PUT } = ...`; Next.js now answers PUT with 405.

- Tool approvals (`approveTool`, `rejectTool`, `alwaysAllowTool`, `resolveInterrupt`) and widening a chat's approval settings document that they need the account holder's own sign-in: with an API key, an app's token or the server proxy the API answers 403 `requires_sign_in` (`ErrorCodeRequiresSignIn`).
- Types regenerated from the API: admin elevation types (`AdminElevate*`, `AdminElevation*`), `MeResponse.platform_power` and `scopes`, scope metadata (`sign_in_only`, `not_for_apps`, `costs_credits`, `automation`, `public_rows`, `staff_only`), `ScopePreset.default` and `grants`, `ApiKeyDTO.grants`, the approvals, secrets:reveal and admin scopes (`admin:pricing` included), and error codes including `requires_sign_in`, `insufficient_scope`, `invalid_ttl`, `invalid_code`, `already_processed` and `expired`.

### Fixed

- `@inferencesh/sdk/proxy/express` cancels the upstream request when the client disconnects. Before, a disconnected chat or task stream kept its upstream connection open, which kept the host process alive after `server.close()`.
- `tasks.watch().done`, `client.run({ wait: true })` and the agent's stream-until-idle no longer hang when a stream closes cleanly before a terminal status (load balancer idle timeout, deploy): the SDK reads the task or chat once and settles from it, rejecting when it is still not terminal.
- Agent chat state always holds `content` as an array: a message the API serializes with `content: null`, or a partial update without content, no longer crashes views that read it. A partial update keeps the content the message had.
- `SDK_VERSION` reads `package.json`, so it cannot drift from the published version.

### Deprecated

- `FlowRunsAPI.update()`: the API refuses it, because a flow run has no caller-writable fields. Use `FlowRunsAPI.updateVisibility()` to change who can see a run. The method stays for compile compatibility.

### Security

- The server proxy forwards only what a frontend needs to run things, listed in `PROXY_ENDPOINTS`: `POST /apps/run`, `POST /files` (uploads of run inputs), `POST /agents/run`, `POST /chats`, `POST /chats/{id}/messages`, `POST /chats/{id}/agent`, `GET /agents/{namespace}/{name}`, reading, polling, streaming, stopping and cancelling the resulting task or chat, and client tool results (`POST /tools/{id}`). Every other call (secrets, API keys, billing, account, file listings, app/agent/flow management, admin, task and chat listings and feeds) answers 403 before the API key is attached, whatever the options. Before, it forwarded any path on `*.inference.sh` with the site's key. A server that proxied other calls for its frontend must make them from its own backend.
- Ids in proxied paths must have the shape the API mints (a lowercase 26-character ULID), so a literal route beside an id is never taken for one: `GET /tasks/stream` (the live feed of every task the key can read), `/tasks/featured`, `/tasks/queue-stats`, `/chats/list` and the like answer 403.
- Tool approvals are not forwarded: approve, reject, always allow, explain, resolving an interrupt, listing a run's interrupts, and chat settings (`allow_all_tools`). The API takes an approval only from the account holder's own sign-in, never an API key, so these could not work through a proxy, and "allow all tools" would have let any visitor holding a chat id approve every call in it. Agents served through a proxy should not use approval-gated tools; use a published agent (embed) for that.
- A target URL with credentials (`https://user:pass@...`) is refused with 400.
- The proxy forwards only to the configured API origin: `apiBaseUrl` / `INFERENCE_API_BASE_URL` when set, else `apiUrl` (default `https://api.inference.sh`). Other `*.inference.sh` hosts are refused with 412. `allowedDomains` patterns must match the whole host.
- `POST /apps/run` through the proxy takes only `app`, `app_id`, `version_id`, `function`, `input`, `stream` and `wait`: a visitor can no longer set `workers`, `infra`, `session`, `session_timeout`, `webhook`, `run_at`, `setup` or `metadata` (403).
- `POST /files` through the proxy takes one file per request, with no `category`, and a declared `size` up to `maxUploadBytes` (413 above it). Uploads count against the API key owner's storage quota.
- With `allowedEndpoints` set, a request that names an app or agent must name an allowed one by its `namespace/name` ref: `app_id`/`version_id` runs and ad-hoc `agent_config` runs are refused, and body keys are matched case-insensitively as the API reads them. Requests about an existing task or chat name it by id and are not checked against `allowedEndpoints`: whoever holds a task or chat id can read, stream, cancel or stop it and send messages in the chat. All visitors share the key, so the id is the only boundary between them.
- The server proxy (`@inferencesh/sdk/proxy`) refuses a target that is not `https:` with 412 before attaching the API key, so a client can no longer make it send `INFERENCE_API_KEY` over plain http. Plain `http:` is allowed only to a loopback host (`localhost`, `*.localhost`, `127.0.0.0/8`, `[::1]`), for a local API in development. A malformed target with `apiBaseUrl` set answers 400 instead of throwing.

## [0.21.0] - 2026-10-08

Breaking: `AgentClient.http` requires `fetch`, the `AppTag*` constants are removed, and `StreamableManagerOptions` is a type alias. See Changed and Removed.

### Added

- `HttpClient.fetch(endpoint, init?)`: fetches an endpoint with the client's auth, headers and credentials mode and resolves with the raw `Response`, for bodies `request()` does not parse (streams, text). A refused response throws the error `request()` would (`InferenceError`, `RequirementsNotMetException`). Type `HttpFetchInit`.
- `StreamRequest` and `StreamRequestInit`: a function that sends a stream's request. `StreamableManager` takes `{ request }` in place of `{ url, headers, credentials }`, and `streamable()` / `streamableRaw()` take one in place of the URL. With `(init) => http.fetch(endpoint, init)` the stream carries the token of the moment it connects and a refusal goes through `onError`. Type `StreamableSource`.
- `onError` gets a third argument, `FailedRequest` (`{ token }`): the bearer token the failed request carried, so a handler that refreshes credentials can tell a request sent before the refresh from one sent after it.
- `getToken` may be async (`() => string | null | undefined | Promise<string | null | undefined>`). `request()`, `fetch()` and the EventSource handshake wait for it.
- `HttpClient.request()` takes `handleErrors` (default `true`). With `handleErrors: false` the caller handles the request's failure itself: `onError` is not called for it, nothing is retried, and the error is thrown as it is.

- Types: `StoreCategoryDTO` and `StoreTagDTO` (`GET /store/categories`, `GET /store/tags`); the decision app contract (`DecisionInput`, `DecisionVisionInput`, `DecisionOutput` and its question and answer types); `ErrorCodeImpersonationReasonRequired`.

### Changed

- `AgentClient.http` requires `fetch` and no longer requires `getStreamableConfig`. A hand-built `AgentClient` must add `http.fetch`; `Inference` and `HttpClient` already have it.
- The streams the SDK opens itself (`tasks.run()` and `tasks.watch()`, `Agent` chat streams, the agent chat in `@inferencesh/sdk/agent`) go through `HttpClient.fetch`. A stream the api refuses now reaches `onError` like a refused request, and fails with an `InferenceError` (`statusCode`, `responseBody`) where it failed with `Error('HTTP <status>: <body>')`.
- A request that got no response (the network failed) goes to `onError` from `fetch()` and the EventSource handshake too, as it already did from `request()`. The failure is thrown unless the handler's retry resolves with a response. A request aborted through its signal is not handed to `onError`.
- The EventSource handshake and `fetch()` take what `onError` resolves with only when it is a `Response`; anything else leaves the refused response in place.
- `StreamableManagerOptions` is a type alias (`StreamableSource & { ... }`), no longer an interface: it cannot be extended with `interface X extends StreamableManagerOptions<T>`; use an intersection.

### Removed

- The `AppTag*` constants (`AppTagTextToImage` and the rest). App tags come from the store: `GET /store/tags`, typed `StoreTagDTO`.

### Deprecated

- `HttpClient.getStreamableConfig()`: a request made from the config bypasses `onError` and carries the token of the moment the config was read. Use `fetch()` or a `StreamRequest`. It throws when `getToken` is async.

## [0.20.1] - 2026-10-08

### Added

- Types: app tags and the decision app category.

## [0.20.0] - 2026-10-07

### Added

- `tasks.files(id)`, `tasks.deleteFiles(id)` and `tasks.delete(id, { files })`: list a task's files and delete them with or without the task.
- Types: task files, MCP Apps (`_meta.ui`, `AppUIRef`, the MCP tool call UI fields), remote tags and policy rules, `AppDTO.resolved_function`, `DescriptionLimit`.

### Changed

- Types: forms lose the bounty and reward fields; a bounty's proof form drops `proof_min_length`.

### Security

- `next` ^16.3.6 (resolves 16.3.8) for GHSA-vcvr-r3jv-pc5j.

## [0.19.0] - 2026-10-04

### Changed

- Types regenerated; the run parameters docs drop `params.variant`.

## [0.18.0] - 2026-10-04

### Added

- `AgentPermissions` and `permissions` on agent configs: what an agent's new chats may do without asking (`allow_all_tools`).
- `PolicyKind` (`RemoteExec`, `Workspace`, `Harness`, `Tool`, `WebFetch`, and the usage kinds `App`, `Agent`, `Knowledge`, `Mcp`, `Flow`) with its constants. `PolicyRuleDTO.kind` is a `PolicyKind`.

### Removed

- `ChatData.always_allowed_tools`. A chat's always-allow list became chat rules (`GET /chats/{id}/rules`); the api no longer sends it.
- `TeamDTO.usage_policy_id`. A workspace's usage policy is a policy attached to it; the org's workspace list carries it.

## [0.17.0] - 2026-10-02

### Changed

- `updateChatSettings` and `switchAgent` merge what the api now answers with into the chat they hold: `ChatSettingsDTO` (`chat_id`, `name`, `visibility`, `allow_all_tools`, `disable_hooks`, `memory`) from `POST /chats/{id}/settings` and `ChatAgentDTO` (`chat_id`, `agent_id`, `agent`, `agent_version_id`, `agent_version`) from `POST /chats/{id}/agent`. The reducer has `MERGE_CHAT_SETTINGS` and `MERGE_CHAT_AGENT` for them; a response for a chat other than the one on screen is ignored. The low-level `updateChatSettings` and `setAgent` in the agent api return those types. Needs an api that answers with them.
- `ChatDTO.chat_messages` is optional: the api leaves it out when it did not load the messages, which it never does on the chat endpoints. Read messages from `GET /chats/{id}/messages`.

### Fixed

- Polling `sendMessage` handled a fetched chat with an unchanged status only when it carried `chat_messages`. It now skips only the poll's own "nothing changed" answer.

## [0.16.0] - 2026-10-02

### Added

- `useAgentActions().getAlwaysAllowOptions(toolInvocationId)`: what "always allow" can save for a call awaiting approval, narrowest first, computed by the api (`GET /chats/{id}/tools/{toolId}/always-allow/options`). Each option has a `key`, a `scope` (`exact`, `prefix`, `folder`, `remote`, `tool`), a `label` such as "npm run commands on laptop", and the chat `rules` it saves; `default` is the narrowest that answers the call again, and `unavailable` says why there are none.
- `useAgentActions().explainTool(toolInvocationId)`: a plain-words explanation of a call awaiting approval, `{ risk_level: 'low' | 'medium' | 'high', explanation, reasoning, risk }` (`POST /chats/{id}/tools/{toolId}/explain`). A model writes it the first time it is asked for and the api keeps it for the call; call it only when the person asks.
- Types: `ToolExplanationDTO`, `ToolRiskLevel`, `AlwaysAllowOptionsDTO`, `AlwaysAllowOptionDTO`, `AlwaysAllowScope`, `AlwaysAllowRequest`, `AlwaysAllowResultDTO`, `PolicyRuleDTO` (with `label`), `AlwaysAllowChoice`.

### Changed

- `useAgentActions().alwaysAllowTool(toolInvocationId, { option })` saves the chosen option and resolves to the saved rules. The second argument used to be the tool name; a string is still accepted and means the api's default. A 409 (stale option) or 400 rejects without putting the chat in the error state.

### Security

- `proxy-addr` 2.0.8 in the lockfile (CVE-2026-90711).

## [0.15.0] - 2026-10-02

### Added

- `useAgentActions().updateChatSettings(settings)`: change a chat's name, visibility, `allow_all_tools` (run every tool without asking; switching it on approves the calls already waiting), `disable_hooks` and `forget_memory` (`POST /chats/{id}/settings`).
- `useAgentActions().switchAgent(agentRef)`: hand the chat to another agent our loop runs; the next message goes to it. A harness agent is refused.
- Types: `ChatSettingsRequest`; `ChatData.allow_all_tools` and `disable_hooks`; per-server MCP headers; API key scope and an optional `last_used_at`; engine-picker provider options.

### Changed

- The `inference-src` export condition is listed before `types`, so a bundler that sets it resolves the TypeScript source.

## [0.14.2] - 2026-10-01

### Added

- Instance types: `InstanceRentalType` (`on_demand`, `spot`), `rental_type` on availability and engine-picker offers, `hourly_price` on spot entries.
- `lifecycleHook(event).builtin(name)` for hooks the platform runs itself.
- `learningHooks({ suggest, learn })`: `suggest` adds the team's matching skills, knowledge and apps to context before each turn (`belt:suggest`); `learn` saves reusable knowledge from the conversation to the team's registry every 10th user turn and before compaction (`belt:extract`). Both are off unless set.
- `BuiltinHookBeltExtract`.

## [0.14.1] - 2026-10-01

### Added

- `internalTools()` builder methods for every category: `knowledge()` (search, read, save and delete skills and knowledge entries), `agent()` (run a copy of the agent on a side task), `skills()`, `artifact()` and `remote()`.
- `InternalToolsConfig.knowledge` and `InternalToolsConfig.agent`.

### Changed

- `InternalToolsConfig.spawn` is now `agent`. The API still reads a stored or sent `spawn` as `agent`.

### Deprecated

- `InternalToolsConfig.host_context`: the API ignores it and no longer offers `get_host_context` or `send_to_host`.

## [0.14.0] - 2026-09-27

### Fixed

- `tasks.create()` returns `TaskResultDTO`, what `POST /apps/run` sends (id, status, output, socket), instead of claiming a full `Task`. `run(..., { wait: false })` fetches the full task with `GET /tasks/{id}` before returning it.
- `teams.list()`, `get()`, `create()` and `update()` return `TeamDTO`, what the server sends, instead of `TeamRelationDTO`.
- `MeResponse` is the generated type (adds `org`, `team_view` and `diagnostics`; `team` is a `TeamDTO`) instead of a hand-written one.

## [0.8.0] - 2026-09-24

### Removed

- The integration-named aliases: `IntegrationsAPI`, `client.integrations`, the `Integration*` type aliases, and `httpTool().auth({ integration, integrationId })`. Use `CredentialsAPI`, `client.credentials`, the `Credential*` types and `auth({ credential, credentialId })`.

## [0.7.0] - 2026-09-23

### Changed

- `client.credentials` (`CredentialsAPI`) replaces `client.integrations` / `IntegrationsAPI`; both old names remain as deprecated aliases
- `httpTool().auth({ credential, credentialId })` writes auth type `credential`; `integration` / `integrationId` still work
- Requirement errors use type `credential` (was `integration`); check against `RequirementTypeCredential`
- `CredentialsAPI.checkRequirements` is typed (`CheckRequirementsRequest` with `credentials`, `CheckRequirementsResponse`)
- API key scopes are `credentials:read` / `credentials:write` (`integrations:*` keys keep working)

## [0.6.8] - 2026-05-20

### Added

- README tool builder section: `httpTool`/`callTool` auth, `mcpTool`, and builder comparison table
- `examples/tool-builder.ts` demonstrates HTTP and MCP tool schemas

- Typed SDK constants for integrations: `IntegrationProvider*`, `IntegrationAuthType*`, `IntegrationStatus*`
- `IntegrationDTO` fields (`provider`, `type`, `auth`, `status`) now use those typed aliases
- Additional `InstanceStatus*` constants (`creating`, `pending_provider`, `error`, `deleting`)
- `ToolParamType*` constants for JSON Schema tool parameter types (distinct from `ToolCallType`)

## [0.6.7] - 2026-05-19

### Added

- `client.sessions` API: `get`, `list`, `keepalive`, and `end` for session lifecycle management
- Session error types: `SessionNotFoundError`, `SessionExpiredError`, `SessionEndedError`
- Agent chat: `sendMessage` file attachments (upload `Blob` or reuse uploaded file `uri`)
- Agent lifecycle: `stopChat()`, `reset()`, and `agent.run()` for structured output via polling
- Task streaming: `onPartialUpdate` callback for partial NDJSON stream payloads
- Client config: `stream` and `pollIntervalMs` for global streaming vs status polling

### Changed

- README documents ad-hoc agent field names (`core_app`, `system_prompt`) and tool builder API
- Polling mode: `run()` rejects if full task fetch fails after a status transition

## [0.1.1] - 2024-11-30

### Added

- Partial data handling for streaming updates (matches Python SDK behavior)
- `onPartialUpdate` callback option to receive list of changed fields
- Export `StreamManager` and `PartialDataWrapper` types

### Fixed

- Stream updates now properly extract data from server's partial update wrapper
- Removed unused `onYield` callback

## [0.1.0] - 2024-11-30

### Added

- Initial release
- `Inference` client class for API communication
- `run()` method for executing tasks with optional waiting
- `cancel()` method for cancelling running tasks
- `uploadFile()` method for file uploads (base64, data URI, Blob)
- Real-time status updates via `onUpdate` callback
- Automatic reconnection for streaming connections
- Full TypeScript support with exported types
- Task status constants (`TaskStatusCompleted`, `TaskStatusFailed`, etc.)

### Features

- Simple, promise-based API
- Streaming status updates via Server-Sent Events
- Automatic file upload handling in task inputs
- Configurable reconnection behavior
- Comprehensive error handling

[Unreleased]: https://github.com/inference-sh/sdk-js/compare/v0.6.8...HEAD
[0.6.8]: https://github.com/inference-sh/sdk-js/compare/v0.6.7...v0.6.8
[0.6.7]: https://github.com/inference-sh/sdk-js/compare/v0.6.6...v0.6.7
[0.1.1]: https://github.com/inference-sh/sdk-js/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/inference-sh/sdk-js/releases/tag/v0.1.0

