# Test-only update key

Made with `tauri signer generate --ci` for `scripts/updater-key.test.mjs`. It signs nothing real: File Butler
never trusts it, and the tests check that its key ID differs from the one in `tauri.conf.json`. The real
update key is made on Matt's PC and lives only there and in the repository secret
(`docs/setup/UPDATES_SETUP.md`).
