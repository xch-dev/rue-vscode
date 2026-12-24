import * as assert from "assert";
import { execFileSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import {
  CodeAction,
  commands,
  CompletionList,
  ConfigurationTarget,
  Diagnostic,
  DocumentSymbol,
  extensions,
  Hover,
  InlayHint,
  languages,
  Location,
  Position,
  Range,
  Selection,
  SignatureHelp,
  SymbolInformation,
  TextDocument,
  TextEdit,
  window,
  workspace,
  WorkspaceEdit,
} from "vscode";

/** The server to test, which the tests start without. */
const SERVER =
  process.env.RUE_LSP ||
  execFileSync(process.platform === "win32" ? "where" : "which", ["rue-lsp"])
    .toString()
    .split(/\r?\n/)[0];

/** Runs the function until it returns something, since the server answers in the background. */
async function eventually<T>(
  what: string,
  run: () => T | undefined | false | Thenable<T | undefined | false>
): Promise<T> {
  const deadline = Date.now() + 15_000;

  while (Date.now() < deadline) {
    const value = await run();

    if (value) {
      return value;
    }

    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  throw new Error(`Timed out waiting for ${what}`);
}

suite("Extension", () => {
  let document: TextDocument;

  /** The position of the text in the document, or of the end of it. */
  function find(text: string, end = false): Position {
    const start = document.getText().indexOf(text);
    assert.notStrictEqual(start, -1, `\`${text}\` isn't in the document`);
    return document.positionAt(start + (end ? text.length : 0));
  }

  function provide<T>(command: string, ...args: unknown[]): Thenable<T> {
    return commands.executeCommand<T>(`vscode.${command}`, ...args);
  }

  async function hover(text: string): Promise<string> {
    const hovers = await provide<Hover[]>(
      "executeHoverProvider",
      document.uri,
      find(text)
    );
    return hovers
      .flatMap(({ contents }) => contents)
      .map((content) => (typeof content === "string" ? content : content.value))
      .join("\n");
  }

  const answers = () => hover("add(point").then((text) => text.includes("fn add"));

  async function setText(text: string) {
    const edit = new WorkspaceEdit();
    const all = new Range(0, 0, document.lineCount, 0);
    edit.replace(document.uri, all, text);
    await workspace.applyEdit(edit);
  }

  const setServer = (server: string | undefined) =>
    workspace
      .getConfiguration("rue")
      .update("server.path", server, ConfigurationTarget.Global);

  suiteTeardown(() => setServer(undefined));

  suiteSetup(async () => {
    await setServer(undefined);

    const [folder] = workspace.workspaceFolders!;
    document = await workspace.openTextDocument(
      path.join(folder.uri.fsPath, "puzzles/main.rue")
    );
    await window.showTextDocument(document);
  });

  test("is activated without a server, and its commands still work", async () => {
    const extension = extensions.getExtension("Rigidity.rue-language")!;
    await eventually("activation", () => extension.isActive);

    for (const command of ["stop", "restart", "start", "stop"]) {
      await commands.executeCommand(`rue-language.${command}Server`);
    }

    assert.strictEqual(await hover("add(point"), "");
  });

  test("starts the server once the setting says where it is", async () => {
    await setServer(SERVER);
    await eventually("the server", answers);
  });

  suite("With a server that doesn't start", () => {
    let directory: string;

    /** The process of each time that the fake server was started, and whether it's running. */
    const processes = () =>
      fs
        .readFileSync(path.join(directory, "log"), "utf8")
        .split("\n")
        .filter(Boolean)
        .map((pid) => {
          try {
            return process.kill(Number(pid), 0);
          } catch {
            return false;
          }
        });

    /** Uses a server that runs the script instead of answering, and waits for it to run. */
    async function useFake(script: string) {
      const server = path.join(directory, "rue-lsp");
      const log = JSON.stringify(path.join(directory, "log"));
      fs.writeFileSync(path.join(directory, "log"), "");
      fs.writeFileSync(
        server,
        `#!/usr/bin/env node\nrequire("fs").appendFileSync(${log}, process.pid + "\\n");\n${script}\n`,
        { mode: 0o755 }
      );
      await setServer(server);
      await eventually("the fake server", () => processes().length > 0);
    }

    suiteSetup(function () {
      if (process.platform === "win32") {
        this.skip();
      }
      directory = fs.mkdtempSync(path.join(os.tmpdir(), "rue-fake-"));
    });

    suiteTeardown(() => fs.rmSync(directory, { recursive: true, force: true }));

    test("doesn't start it again if it crashes or it's stopped", async () => {
      await useFake("setTimeout(() => process.exit(1), 500);");
      await new Promise((resolve) => setTimeout(resolve, 2000));
      assert.deepStrictEqual(processes(), [false]);

      await commands.executeCommand("rue-language.startServer");
      await eventually("it to start again", () => processes().length > 1);
      await commands.executeCommand("rue-language.stopServer");
      await new Promise((resolve) => setTimeout(resolve, 2000));
      assert.deepStrictEqual(processes(), [false, false]);
    });

    test("kills it if it never answers", async () => {
      await setServer(undefined);
      await useFake("setInterval(() => {}, 1000);");
      await setServer(SERVER);
      await eventually("the server", answers);
      assert.deepStrictEqual(processes(), [false]);
    });
  });

  test("can be stopped, started and restarted", async () => {
    await commands.executeCommand("rue-language.stopServer");
    assert.strictEqual(await hover("add(point"), "");

    await commands.executeCommand("rue-language.startServer");
    await eventually("the server after it's started", answers);

    // Restarting it again while it's still starting doesn't leave two running
    await Promise.all([
      commands.executeCommand("rue-language.restartServer"),
      commands.executeCommand("rue-language.restartServer"),
    ]);
    await eventually("the server after it's restarted", answers);

    const hovers = await provide<Hover[]>(
      "executeHoverProvider",
      document.uri,
      find("add(point")
    );
    assert.strictEqual(hovers.length, 1);
  });

  test("hover", async () => {
    assert.match(await hover("add(point"), /fn add\(left: Int, right: Int\) -> Int/);
  });

  test("diagnostics and quick fixes", async () => {
    const diagnostic = await eventually<Diagnostic>("the diagnostic", () =>
      languages
        .getDiagnostics(document.uri)
        .find(({ code }) => code === "unnecessary_return")
    );
    assert.match(document.getText(diagnostic.range), /return/);

    const actions = await provide<CodeAction[]>(
      "executeCodeActionProvider",
      document.uri,
      diagnostic.range
    );
    const fix = actions.find(({ edit }) => edit?.has(document.uri));
    assert.ok(fix, JSON.stringify(actions));
  });

  test("definitions and references", async () => {
    const [definition] = await provide<Location[]>(
      "executeDefinitionProvider",
      document.uri,
      find("add(point")
    );
    assert.deepStrictEqual(definition.range.start, find("add(left"));

    const references = await provide<Location[]>(
      "executeReferenceProvider",
      document.uri,
      find("add(left")
    );
    assert.strictEqual(references.length, 2);
  });

  test("renaming", async () => {
    const edit = await provide<WorkspaceEdit>(
      "executeDocumentRenameProvider",
      document.uri,
      find("add(point"),
      "plus"
    );
    assert.strictEqual(edit.get(document.uri).length, 2);
  });

  test("outline and workspace symbols", async () => {
    const outline = await provide<DocumentSymbol[]>(
      "executeDocumentSymbolProvider",
      document.uri
    );
    assert.deepStrictEqual(
      outline.map(({ name }) => name),
      ["Point", "add", "main"]
    );
    assert.deepStrictEqual(
      outline[0].children.map(({ name }) => name),
      ["x", "y"]
    );

    const symbols = await provide<SymbolInformation[]>(
      "executeWorkspaceSymbolProvider",
      "add"
    );
    assert.ok(symbols.some(({ name }) => name === "add"));
  });

  test("signature help", async () => {
    const help = await provide<SignatureHelp>(
      "executeSignatureHelpProvider",
      document.uri,
      find("add(point.x, ", true),
      ","
    );
    assert.strictEqual(help.signatures.length, 1);
    assert.strictEqual(
      help.signatures[0].activeParameter ?? help.activeParameter,
      1
    );
  });

  test("inlay hints, and their settings", async () => {
    const labels = async () => {
      const hints = await provide<InlayHint[]>(
        "executeInlayHintProvider",
        document.uri,
        new Range(0, 0, document.lineCount, 0)
      );
      return hints
        .map(({ label }) =>
          typeof label === "string"
            ? label
            : label.map(({ value }) => value).join("")
        )
        .join(" ");
    };

    assert.match(await labels(), /: Int/);
    assert.match(await labels(), /left:/);

    const settings = workspace.getConfiguration("rue.inlayHints");
    await settings.update("types", false, ConfigurationTarget.Global);
    await eventually("the hints to change", async () => {
      const text = await labels();
      return !text.includes(": Int") && text.includes("left:");
    });

    // A restarted server uses the settings as they are now
    await commands.executeCommand("rue-language.restartServer");
    await eventually("the server", answers);
    assert.doesNotMatch(await labels(), /: Int/);

    await settings.update("types", undefined, ConfigurationTarget.Global);
    await eventually("the hints to change back", async () =>
      (await labels()).includes(": Int")
    );
  });

  test("completion", async () => {
    const complete = async (text: string, trigger?: string) => {
      const list = await provide<CompletionList>(
        "executeCompletionItemProvider",
        document.uri,
        find(text, true),
        trigger
      );
      return list.items.map(({ label }) =>
        typeof label === "string" ? label : label.label
      );
    };

    const fields = await complete("add(point.", ".");
    assert.ok(fields.includes("x") && fields.includes("y"), fields.join());

    const names = await complete("let sum = a");
    assert.ok(names.includes("add"), names.join());
  });

  test("formatting, with the settings of the project", async () => {
    const edits = await provide<TextEdit[]>(
      "executeFormatDocumentProvider",
      document.uri,
      { tabSize: 4, insertSpaces: true }
    );
    assert.ok(edits.length > 0);

    const original = document.getText();
    const edit = new WorkspaceEdit();
    edit.set(document.uri, edits);
    await workspace.applyEdit(edit);
    assert.match(document.getText(), /^ {2}left \+ right$/m);

    await setText(original);
  });

  test("diagnostics as the document is edited", async () => {
    const original = document.getText();
    const errors = () =>
      languages
        .getDiagnostics(document.uri)
        .filter(({ severity }) => severity === 0);

    assert.deepStrictEqual(errors(), []);
    await setText(original.replace("left + right", "left + missing"));
    await eventually("the error", () => errors().length > 0);
    await setText(original);
    await eventually("the error to go away", () => errors().length === 0);
  });

  test("the enter key, brackets and comments", async () => {
    const editor = await window.showTextDocument(document);
    const original = document.getText();

    const typed = async (text: string, line: number, run: () => Thenable<unknown>) => {
      await setText(text);
      const { end } = document.lineAt(line).range;
      editor.selection = new Selection(end, end);
      // Closing brackets are only outdented once the lines before them have been highlighted
      await new Promise((resolve) => setTimeout(resolve, 300));
      await run();
      return document.getText().replace(/\r\n/g, "\n");
    };
    const type = (text: string) => commands.executeCommand("type", { text });

    assert.strictEqual(await typed("  /// Doc", 0, () => type("\n")), "  /// Doc\n  /// ");
    assert.strictEqual(await typed("  // Not", 0, () => type("\n")), "  // Not\n  ");
    assert.strictEqual(await typed("    //// Not", 0, () => type("\n")), "    //// Not\n    ");
    assert.strictEqual(await typed("fn f() ", 0, () => type("{")), "fn f() {}");
    assert.strictEqual(
      await typed("fn f() {", 0, () => type("\n")),
      "fn f() {\n    "
    );
    assert.strictEqual(
      await typed("let x = f(", 0, () => type("\n")),
      "let x = f(\n    "
    );
    assert.strictEqual(
      await typed("fn f() {\n    x\n    ", 2, () => type("}")),
      "fn f() {\n    x\n}"
    );
    assert.strictEqual(
      await typed("a", 0, () => commands.executeCommand("editor.action.commentLine")),
      "// a"
    );

    await setText(original);
  });
});
