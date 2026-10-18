# Security review (build plan task 9.4, 2026-10-18)

A pass over the hard limits (BUILD_PLAN §3), logging, the default permission mode and the Bypass
warning, at the end of Phase 8. Everything below was run or read on this date; where a check is
enforced by a test, the test is named so it keeps holding.

## 1. Hard limits

Every hard-limit suite was re-run; all pass. Each limit has tests that try to break it.

| Limit                                                            | Enforced in                                                                 | Tests that try to break it                                                                                                                                                                                                                                                                                                                                                                                             |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| File access only inside approved folders                         | `pathguard.rs` (every app file operation goes through `PathGuard::resolve`) | `pathguard`: `reads_and_writes_inside_an_approved_folder`, `rejects_absolute_paths_outside_approved_folders`, `rejects_relative_paths_without_a_root_and_unknown_roots`, `removing_a_folder_revokes_access`, `a_deleted_or_replaced_folder_is_detected_and_can_be_reopened`; plus the tool, chat, attachment, search and project suites below                                                                          |
| Never `.obsidian/`                                               | `pathguard.rs` (any spelling, any depth), listings hide it                  | `rejects_obsidian_config_however_it_is_spelled`, `hides_obsidian_from_listings`, `rejects_rename_into_obsidian_and_across_folders`, `rejects_symlinks_into_obsidian_but_allows_links_inside_the_folder`, `protects_the_fixture_vault` (the fixture's `.obsidian` canary key never appears)                                                                                                                             |
| `..`, escaping symlinks, absolute paths outside                  | `pathguard.rs`                                                              | `rejects_parent_directory_traversal_in_every_form`, `rejects_symlinks_that_escape_the_folder`, `rejects_empty_nul_and_overlong_paths`, `file_operations_cannot_escape_even_if_a_check_is_bypassed`, `refuses_to_approve_bad_folders`                                                                                                                                                                                   |
| OS keychain only through the key-storage module                  | `secrets.rs`                                                                | Checked by search: `secrets.rs` is the only file that uses the keyring crate. No command returns a stored key or MCP secret to the webview (keys: `set_api_key`, `has_api_key`, `delete_api_key` only; MCP settings carry variable and header **names**, values stay in the secret store).                                                                                                                             |
| The UI can't override them; every tool call passes the Rust gate | `gate.rs` (hard limits first, in every mode), `rules.rs`                    | `gate`: `hard_limits_block_in_every_mode_without_asking`, `confirmed_bypass_still_obeys_the_hard_limits`, `reads_and_hard_limits_never_reach_the_reviewer`, `auto_uses_the_rules_engine`, `a_review_answer_needs_a_call_waiting_on_review`; `rules`: `every_combination_blocks_on_any_refusal_and_never_allows_more_than_reads`; `mcp`, `shell_tool`, `vault_tools` (tools refused outside folders and in `.obsidian`) |

Suites re-run (Rust, `cargo test --lib <module>::`): `pathguard` 15, `gate` 27, `rules` 3,
`vault_tools` 14, `shell_tool` 7, `projects` 6, `mcp` 15, `secrets` 5 (1 ignored: needs a real
keychain), `attachments` 9, `chats` 9, `search` 11, `provider_http` 9. All pass.

**File access outside the path guard.** A search for direct file system calls outside
`pathguard.rs` (test modules excluded) found only these, each with a narrow source:

- `attachments.rs` `read_picked`: a file the user chose in the native file dialog (the webview
  can't name a path), refusing folders, `.obsidian` and oversized files.
- `settings.rs`, `secrets.rs`, `fsutil.rs`: the app's own config folder.
- `libraries.rs`: canonicalizing a folder the user is adding as a library.
- `mcp_import.rs`: reading other apps' MCP config files at fixed, known locations, read only,
  to offer an import (6.2).

## 2. No secrets in logs

- The app and the shared packages contain **one** logging call: `eprintln!` when the file
  watcher fails to start (`lib.rs`), which prints a path and an OS error. There are no
  `console.*` calls in app or package code.
- New test `scripts/no-logging.test.ts` fails if any logging call is added to app or package
  code (Rust test modules and `*.test.ts` aside) without being listed, with a reason, in its
  allow list.
- Provider keys are sent only as request headers, set in Rust (`provider_http.rs`), and only over
  https or to localhost (`only_sends_keys_over_https_or_to_localhost`). A key the webview tries to
  send is dropped (`streams_chunks_in_order_and_attaches_only_the_stored_key`). Error messages name
  the provider's label, never the key or the full URL.
- Secrets typed into chats are redacted before they reach a model (4.6, `redaction` tests), and
  the shell gets a clean environment without API keys (D14, `shell_tool` tests).
- The dev log of an app start was checked: no keys or tokens.

## 3. Manual is the default everywhere

| Where a mode comes from                          | Result                                                                       | Test                                                                                                    |
| ------------------------------------------------ | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Settings, fresh                                  | Manual                                                                       | `settings`: `missing_file_gives_safe_defaults`; `modeDefaults.test.ts`                                  |
| Settings file edited to Bypass, Auto or nonsense | Manual, with a warning (the setting only accepts Manual, Accept edits, Plan) | `settings`: `a_settings_file_cant_make_bypass_or_auto_the_default` (new)                                |
| A new chat file                                  | Manual, or the default from Settings; never Bypass, Auto or an unknown value | `modeDefaults.test.ts` (new)                                                                            |
| A chat file asking for Bypass                    | Manual until the user confirms Bypass in the native dialog this session      | `gate`: `bypass_needs_confirming_for_that_chat_this_session`; `ChatView.modes.test.ts`                  |
| A chat file asking for Auto                      | Manual, with a notice, until the user chooses Auto                           | `ChatView.modes.test.ts`, `modeDefaults.test.ts`                                                        |
| An unknown mode sent to Rust                     | Manual                                                                       | `gate`: `unknown_modes_are_manual`                                                                      |
| Auto after 3 denials in a row or 20 in a session | Manual (in Rust)                                                             | `gate`: `three_denials_in_a_row_switch_the_chat_to_manual`, `an_allow_resets_the_run_but_not_the_total` |
| Auto with no reviewer, or a reviewer that fails  | Asks, like Manual                                                            | `gate`: `auto_without_a_reviewer_asks`; `reviewer.test.ts`, `reviews.test.ts`                           |

## 4. Bypass shows its warning

Bypass applies to a chat only after the user confirms Rust's native warning dialog
(`enable_bypass`), which the webview can open but not answer (D5). It lasts for the session and
is never saved as confirmed. The dialog's text is now the constant `BYPASS_WARNING`, tested by
`the_bypass_warning_says_what_bypass_does_and_what_still_holds`; the UI side (nothing changes
without the confirmation, the "Bypass is on" bar, turning it off) by `ChatView.modes.test.ts`.

## 5. Findings and fixes

1. **Fixed:** the Bypass warning didn't mention MCP tools, which Bypass also runs unasked. It
   now says "runs commands and uses MCP tools".
2. **Fixed:** `createChatFile` wrote an unknown `permissionMode` into a new file as given.
   Readers already treat unknown modes as Manual, so this couldn't loosen anything, but a writer
   now only writes Manual, Accept edits or Plan.
3. **Not changed, noted:** `secrets` has one ignored test that needs a real OS keychain; it was
   not run here. The Linux keychain fallback is part of 9.3, deferred.
