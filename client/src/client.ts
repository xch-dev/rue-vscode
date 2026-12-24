import { ChildProcess, spawn } from "child_process";
import {
  CloseAction,
  ErrorHandler,
  LanguageClient,
  LanguageClientOptions,
  State,
} from "vscode-languageclient/node";

/** How long to wait for a server that's still starting before it's killed instead of stopped. */
const START_TIMEOUT = 5000;

/**
 * A client for one server, which is started again if it crashes, until it's shut down for good.
 * After that, or if the server couldn't be started, another client is needed.
 */
export class RueClient extends LanguageClient {
  private server: ChildProcess | undefined;
  private isShutDown = false;

  constructor(
    command: string,
    cwd: string | undefined,
    options: LanguageClientOptions
  ) {
    // The client's own handler starts the server again whenever the connection to it is lost, even
    // if that's because it was shut down while it was starting
    const errorHandler: ErrorHandler = {
      error: (...args) => defaultHandler.error(...args),
      closed: () =>
        this.isShutDown
          ? { action: CloseAction.DoNotRestart, handled: true }
          : defaultHandler.closed(),
    };

    super(
      "rue-language",
      "Rue Language Server",
      () => this.launch(command, cwd),
      {
        ...options,
        errorHandler,
        // The error is shown once by `error`, instead of twice
        initializationFailedHandler: () => false,
      }
    );

    const defaultHandler = this.createDefaultErrorHandler();
  }

  /** Stops the server, however far it is with starting, and makes sure that it's gone. */
  async shutDown() {
    this.isShutDown = true;

    // A server can't be asked to stop until it has started
    if (this.state === State.Starting) {
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, START_TIMEOUT);
      });
      await Promise.race([this.start().catch(() => undefined), timeout]);
      clearTimeout(timer);
    }

    if (this.state === State.Running) {
      // The reason that it didn't stop is logged, and it's killed below
      await this.stop().catch(() => undefined);
    }

    this.server?.kill();
  }

  /** The errors of a server that's shut down are only logged. */
  override error(
    message: string,
    data?: unknown,
    showNotification?: boolean | "force"
  ) {
    super.error(message, data, this.isShutDown ? false : showNotification);
  }

  private launch(
    command: string,
    cwd: string | undefined
  ): Promise<ChildProcess> {
    return new Promise((resolve, reject) => {
      if (this.isShutDown) {
        reject(new Error("The server was stopped"));
        return;
      }

      const server = spawn(command, { cwd });
      this.server = server;

      server.on("spawn", () => resolve(server));
      server.on("error", reject);
      server.on("exit", (code, signal) =>
        this.outputChannel.appendLine(
          `The server exited with ${signal ?? `code ${code}`}`
        )
      );
    });
  }
}
