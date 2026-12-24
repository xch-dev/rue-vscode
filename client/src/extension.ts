import {
  commands,
  env,
  ExtensionContext,
  OutputChannel,
  Uri,
  window,
  workspace,
} from "vscode";

import {
  LanguageClient,
  RevealOutputChannelOn,
  State,
} from "vscode-languageclient/node";

import {
  defaultLookup,
  findServer,
  missingFeatures,
  ServerLocation,
} from "./server";

const INSTALLATION_GUIDE = "https://rue-lang.com/docs/installation";
const IGNORE_OUTDATED = "ignoreOutdatedServer";

/** How long to wait for a server that's still starting before giving up on stopping it. */
const START_TIMEOUT = 5000;

let context: ExtensionContext;
let output: OutputChannel;

/** The client of the server that was last started, unless it was stopped since. */
let client: LanguageClient | undefined;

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
  startServer();
}

/**
 * Starts the server, unless it's already running. This doesn't wait for it to be ready, so that one
 * that never is can still be restarted.
 *
 * Each start has a client of its own, since one that couldn't start its server can't be used again.
 */
function startServer() {
  if (client && client.state !== State.Stopped) {
    return;
  }

  const settings = workspace.getConfiguration("rue");
  const server = findServer(
    defaultLookup(
      settings.get("server.path", ""),
      workspace.workspaceFolders?.find(({ uri }) => uri.scheme === "file")?.uri
        .fsPath
    )
  );

  if (!("command" in server)) {
    client = undefined;
    void reportMissingServer(server);
    return;
  }

  output.appendLine(`Starting ${server.command}`);

  const started = new LanguageClient(
    "rue-language",
    "Rue Language Server",
    { command: server.command },
    {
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
    }
  );

  client = started;

  started.start().then(
    () => reportOutdatedServer(started),
    // The client has already shown the error
    () => undefined
  );
}

async function stopServer() {
  const stopped = client;
  client = undefined;

  if (!stopped) {
    return;
  }

  // A server can't be stopped until it has started
  if (stopped.state === State.Starting) {
    const started = stopped.start().then(
      () => true,
      () => true
    );
    const timeout = new Promise<boolean>((resolve) =>
      setTimeout(() => resolve(false), START_TIMEOUT)
    );

    if (!(await Promise.race([started, timeout]))) {
      output.appendLine("The server didn't start in time, so it's left behind");
      void started.then(() => stopRunning(stopped));
      return;
    }
  }

  await stopRunning(stopped);
}

async function stopRunning(stopped: LanguageClient) {
  if (stopped.state === State.Running) {
    // The client logs why the server didn't shut down, and then kills it
    await stopped.stop().catch(() => undefined);
  }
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

async function reportOutdatedServer(started: LanguageClient) {
  const missing = missingFeatures(started.initializeResult?.capabilities ?? {});

  if (missing.length === 0) {
    return;
  }

  const message =
    `This version of the Rue language server is out of date, so it doesn't have ${missing.join(", ")}. ` +
    "Update it with `cargo install rue-lsp`.";

  output.appendLine(message);

  if (context.globalState.get(IGNORE_OUTDATED)) {
    return;
  }

  const ignore = "Don't Show Again";

  if ((await window.showWarningMessage(message, ignore)) === ignore) {
    await context.globalState.update(IGNORE_OUTDATED, true);
  }
}
