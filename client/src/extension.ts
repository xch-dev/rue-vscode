import { existsSync } from "fs";
import {
  commands,
  env,
  ExtensionContext,
  OutputChannel,
  Uri,
  window,
  workspace,
} from "vscode";

import { RevealOutputChannelOn, State } from "vscode-languageclient/node";

import { RueClient } from "./client";
import {
  defaultLookup,
  findServer,
  missingFeatures,
  ServerLocation,
} from "./server";

const INSTALLATION_GUIDE = "https://rue-lang.com/docs/installation";
const IGNORE_OUTDATED = "ignoreOutdatedServer";

let context: ExtensionContext;
let output: OutputChannel;

/** The client of the server that was last started, unless it was stopped since. */
let client: RueClient | undefined;

/** Starting and stopping are done one at a time, in the order they were asked for. */
let queue: Promise<void> = Promise.resolve();

export function activate(extensionContext: ExtensionContext) {
  context = extensionContext;
  output = window.createOutputChannel("Rue Language Server");

  context.subscriptions.push(
    output,
    commands.registerCommand("rue-language.startServer", () =>
      enqueue(startServer)
    ),
    commands.registerCommand("rue-language.stopServer", () =>
      enqueue(stopServer)
    ),
    commands.registerCommand("rue-language.restartServer", () =>
      enqueue(restartServer)
    ),
    workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration("rue.server.path")) {
        void enqueue(restartServer);
      }
    })
  );

  void enqueue(startServer);
}

export function deactivate(): Thenable<void> {
  return enqueue(stopServer);
}

function enqueue(task: () => void | Promise<void>): Promise<void> {
  const result = queue.then(task);
  queue = result.catch((error) => output.appendLine(String(error)));
  return result;
}

async function restartServer() {
  await stopServer();
  await startServer();
}

/**
 * Starts the server, unless it's already running. This doesn't wait for it to be ready, so that one
 * that never is can still be restarted.
 */
async function startServer() {
  if (client && client.state !== State.Stopped) {
    return;
  }

  // One that couldn't start its server can't be used again
  await stopServer();

  const settings = workspace.getConfiguration("rue");
  const folder = workspace.workspaceFolders?.find(
    ({ uri }) => uri.scheme === "file" && existsSync(uri.fsPath)
  )?.uri.fsPath;
  const server = findServer(defaultLookup(settings.get("server.path", ""), folder));

  if (!("command" in server)) {
    void reportMissingServer(server);
    return;
  }

  output.appendLine(`Starting ${server.command}`);

  const started = new RueClient(server.command, folder, {
    documentSelector: [{ scheme: "file", language: "rue" }],
    outputChannel: output,
    // Failed requests are only logged. Otherwise, saving a file that has a syntax error shows an
    // error each time if it's formatted on save, since it can't be. A server that doesn't start or
    // that keeps crashing is still shown
    revealOutputChannelOn: RevealOutputChannelOn.Never,
    // The server reads which inlay hints to show from these when it starts
    initializationOptions: { inlayHints: settings.get("inlayHints") },
    synchronize: {
      // Sends the `rue` settings to the server whenever they change. The server registers its own
      // watchers for `.rue` files and `Rue.toml`
      configurationSection: "rue",
    },
  });

  client = started;

  started.start().then(
    () => reportOutdatedServer(started),
    // The client has already shown the error, but the server may still be running
    () => started.shutDown()
  );
}

async function stopServer() {
  const stopped = client;
  client = undefined;
  await stopped?.shutDown();
}

async function reportMissingServer(
  server: Exclude<ServerLocation, { command: string }>
) {
  const guide = "Installation Guide";
  const settings = "Open Settings";

  let message =
    "The Rue language server isn't installed. Install it with `cargo install rue-lsp`, " +
    'then run "Rue: Restart Server".';

  if (server.missing !== undefined) {
    const source =
      server.source === "setting"
        ? "the `rue.server.path` setting"
        : "the `SERVER_PATH` environment variable";
    message = `The Rue language server isn't at \`${server.missing}\`, which is set by ${source}.`;
  }

  output.appendLine(message);

  switch (await window.showErrorMessage(message, guide, settings)) {
    case guide:
      await env.openExternal(Uri.parse(INSTALLATION_GUIDE));
      break;
    case settings:
      await commands.executeCommand(
        "workbench.action.openSettings",
        "rue.server.path"
      );
      break;
  }
}

async function reportOutdatedServer(started: RueClient) {
  const capabilities = started.initializeResult?.capabilities;

  // It may have been stopped already
  if (!capabilities || started !== client) {
    return;
  }

  const missing = missingFeatures(capabilities);

  if (missing.length === 0) {
    return;
  }

  const message =
    `This version of the Rue language server is out of date, so it doesn't have ${missing.join(", ")}. ` +
    'To update it, run "Rue: Stop Server", then `cargo install rue-lsp`, and then "Rue: Start Server".';

  output.appendLine(message);

  if (context.globalState.get(IGNORE_OUTDATED)) {
    return;
  }

  const ignore = "Don't Show Again";

  if ((await window.showWarningMessage(message, ignore)) === ignore) {
    await context.globalState.update(IGNORE_OUTDATED, true);
  }
}
