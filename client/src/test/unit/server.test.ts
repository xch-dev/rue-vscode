import * as assert from "assert";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { findServer, missingFeatures, ServerLookup } from "../../server";

suite("Finding the server", () => {
  let root: string;
  let lookup: ServerLookup;

  /** Creates a file in the temporary directory, which is executable unless it's said not to be. */
  function create(file: string, mode = 0o755): string {
    const created = path.join(root, file);
    fs.mkdirSync(path.dirname(created), { recursive: true });
    fs.writeFileSync(created, "", { mode });
    return created;
  }

  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "rue-vscode-"));
    lookup = {
      setting: "",
      env: { PATH: [path.join(root, "a"), "", path.join(root, "b")].join(path.delimiter) },
      home: path.join(root, "home"),
      cwd: path.join(root, "workspace"),
      platform: "linux",
    };
  });

  teardown(() => fs.rmSync(root, { recursive: true }));

  test("looks in each place in order", () => {
    assert.deepStrictEqual(findServer(lookup), {});

    const cargo = create("home/.cargo/bin/rue-lsp");
    assert.deepStrictEqual(findServer(lookup), { command: cargo });

    const onPath = create("b/rue-lsp");
    assert.deepStrictEqual(findServer(lookup), { command: onPath });

    lookup.env.SERVER_PATH = create("environment/rue-lsp");
    assert.deepStrictEqual(findServer(lookup), {
      command: lookup.env.SERVER_PATH,
    });

    lookup.setting = create("setting/rue-lsp");
    assert.deepStrictEqual(findServer(lookup), { command: lookup.setting });
  });

  test("doesn't run another server than the one that was asked for", () => {
    create("a/rue-lsp");

    lookup.env.SERVER_PATH = "/missing/rue-lsp";
    assert.deepStrictEqual(findServer(lookup), {
      missing: "/missing/rue-lsp",
      source: "environment",
    });

    lookup.setting = "missing-lsp";
    assert.deepStrictEqual(findServer(lookup), {
      missing: "missing-lsp",
      source: "setting",
    });
  });

  test("accepts names, and paths relative to the home directory and the workspace", () => {
    const named = create("b/other-lsp");
    const inHome = create("home/bin/rue-lsp");
    const inWorkspace = create("workspace/target/rue-lsp");

    for (const [setting, command] of [
      ["other-lsp", named],
      ["~/bin/rue-lsp", inHome],
      ["target/rue-lsp", inWorkspace],
      [` ${named} `, named],
    ]) {
      assert.deepStrictEqual(findServer({ ...lookup, setting }), { command });
    }
  });

  test("uses CARGO_HOME", () => {
    lookup.env.CARGO_HOME = path.join(root, "cargo");
    const command = create("cargo/bin/rue-lsp");
    assert.deepStrictEqual(findServer(lookup), { command });
  });

  test("skips directories, and files that can't be run", function () {
    fs.mkdirSync(path.join(root, "a/rue-lsp"), { recursive: true });

    if (process.platform !== "win32") {
      create("b/rue-lsp", 0o644);
    }

    assert.deepStrictEqual(findServer(lookup), {});
  });

  test("adds the extension on Windows", () => {
    const command = create("a/rue-lsp.exe");
    assert.deepStrictEqual(findServer(lookup), {});
    assert.deepStrictEqual(findServer({ ...lookup, platform: "win32" }), {
      command,
    });
  });
});

suite("Outdated servers", () => {
  const released = {
    // What `rue-lsp` 0.12 says it can do
    "0.12": {
      hoverProvider: true,
      definitionProvider: true,
      referencesProvider: true,
      documentFormattingProvider: true,
      codeActionProvider: true,
      completionProvider: {},
    },
  };

  test("lists the features that are missing", () => {
    assert.deepStrictEqual(missingFeatures(released["0.12"]), [
      "renaming",
      "signature help",
      "inlay hints",
      "the outline",
      "workspace symbols",
    ]);
  });

  test("lists nothing for a current server", () => {
    assert.deepStrictEqual(
      missingFeatures({
        ...released["0.12"],
        renameProvider: { prepareProvider: true },
        signatureHelpProvider: {},
        inlayHintProvider: true,
        documentSymbolProvider: true,
        workspaceSymbolProvider: true,
      }),
      []
    );
  });
});
