# Rue Language

This extension adds support for the [Rue](https://rue-lang.com) programming language for [Chia](https://chia.net).

It highlights Rue files on its own. Everything else comes from the Rue language server, `rue-lsp`:

- Diagnostics as you type, with quick fixes
- Hover information, go to definition, and find references
- Completion and signature help
- Renaming
- Inlay hints for types, generic arguments and parameter names
- The outline, and workspace symbols
- Formatting

## Installing the language server

With the [Rust toolchain](https://rustup.rs) installed, run:

```bash
cargo install rue-lsp
```

Then open a Rue file, or run **Rue: Restart Server** from the Command Palette if one is already open.

To update the server, run **Rue: Stop Server**, the same `cargo install` command, and then **Rue: Start Server**.
Renaming, signature help, inlay hints, the outline and workspace
symbols need version 0.13 or later.

The extension uses the first of these that's set or exists:

1. The `rue.server.path` setting
2. The `SERVER_PATH` environment variable
3. `rue-lsp` on your `PATH`
4. `rue-lsp` where `cargo install` puts it, which is `~/.cargo/bin` by default

If the server doesn't start, its log is under **Rue Language Server** in the Output panel.

## Settings

| Setting                          | Default | Description                                                                                  |
| -------------------------------- | ------- | -------------------------------------------------------------------------------------------- |
| `rue.server.path`                |         | The path of `rue-lsp`, if it isn't found on its own.                                         |
| `rue.inlayHints.types`           | `true`  | Show the types of `let` bindings and lambda parameters that don't have one written.          |
| `rue.inlayHints.genericArguments` | `true`  | Show the generic arguments that were inferred for a call.                                    |
| `rue.inlayHints.parameterNames`  | `true`  | Show the names of the parameters that the arguments of a call are for.                       |

## Formatting

**Format Document** formats the whole file. To format whenever a Rue file is saved, enable:

```json
"[rue]": {
  "editor.formatOnSave": true
}
```

Formatting uses the nearest project's `Rue.toml` settings, which have these defaults:

```toml
[formatter]
max_width = 100
indent_width = 4
single_quote = false
```

## Development

`npm install` installs the dependencies, and `npm test` checks the grammar and how the server is found.
`npm run test:e2e` tests the extension in VS Code with the `rue-lsp` on your `PATH`, or the one that
`RUE_LSP` is set to.
