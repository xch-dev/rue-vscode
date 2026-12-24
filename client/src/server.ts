import * as fs from "fs";
import * as os from "os";
import * as path from "path";

/** Where to look for the language server, all of which is passed in so that it can be tested. */
export interface ServerLookup {
  /** The `rue.server.path` setting, which is empty if it isn't set. */
  setting: string;
  env: NodeJS.ProcessEnv;
  home: string;
  /** What relative paths are relative to, which is where the server is run. */
  cwd: string;
  platform: NodeJS.Platform;
}

/** The server to run, or where it was expected to be if it isn't there. */
export type ServerLocation =
  | { command: string }
  | { missing: string; source: "setting" | "environment" }
  | { missing?: undefined };

/**
 * Finds the language server: the `rue.server.path` setting, then the `SERVER_PATH` environment
 * variable, then `rue-lsp` on the `PATH`, and then where `cargo install` puts it, since an editor
 * that isn't opened from a terminal may not have that on its `PATH`.
 *
 * A server that was asked for but isn't there is reported, rather than running another one.
 */
export function findServer(lookup: ServerLookup): ServerLocation {
  const { env, home } = lookup;
  const setting = lookup.setting.trim();

  if (setting) {
    const command = findCommand(setting, lookup);
    return command ? { command } : { missing: setting, source: "setting" };
  }

  if (env.SERVER_PATH) {
    const command = findCommand(env.SERVER_PATH, lookup);
    return command
      ? { command }
      : { missing: env.SERVER_PATH, source: "environment" };
  }

  const cargoBin = path.join(env.CARGO_HOME || path.join(home, ".cargo"), "bin");
  const command =
    findCommand("rue-lsp", lookup) ??
    findFile(path.join(cargoBin, "rue-lsp"), lookup);

  return command ? { command } : {};
}

/** Finds a command, which is either a path or a name to look for on the `PATH`. */
function findCommand(
  command: string,
  lookup: ServerLookup
): string | undefined {
  if (/^~[\\/]/.test(command)) {
    return findFile(path.join(lookup.home, command.slice(2)), lookup);
  }

  if (path.basename(command) !== command) {
    return findFile(path.resolve(lookup.cwd, command), lookup);
  }

  for (const directory of (lookup.env.PATH ?? "").split(path.delimiter)) {
    const file =
      directory && findFile(path.resolve(lookup.cwd, directory, command), lookup);

    if (file) {
      return file;
    }
  }

  return undefined;
}

/** The path of an executable file, which can be written without its `.exe` on Windows. */
function findFile(file: string, lookup: ServerLookup): string | undefined {
  const candidates =
    lookup.platform === "win32" ? [file, `${file}.exe`] : [file];

  return candidates.find((candidate) => {
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return fs.statSync(candidate).isFile();
    } catch {
      return false;
    }
  });
}

/** Where to look for the language server in the environment that the extension runs in. */
export function defaultLookup(
  setting: string,
  cwd: string | undefined
): ServerLookup {
  return {
    setting,
    env: process.env,
    home: os.homedir(),
    cwd: cwd ?? process.cwd(),
    platform: process.platform,
  };
}

/**
 * What the current language server can do that an older one can't, by the capability it says it has
 * when it starts. It doesn't say which version it is.
 */
const FEATURES: [string, string][] = [
  ["documentFormattingProvider", "formatting"],
  ["codeActionProvider", "quick fixes"],
  ["renameProvider", "renaming"],
  ["signatureHelpProvider", "signature help"],
  ["inlayHintProvider", "inlay hints"],
  ["documentSymbolProvider", "the outline"],
  ["workspaceSymbolProvider", "workspace symbols"],
];

/** The names of the features that a server with these capabilities is too old to have. */
export function missingFeatures(capabilities: object): string[] {
  const has = capabilities as Record<string, unknown>;
  return FEATURES.filter(([capability]) => !has[capability]).map(
    ([, name]) => name
  );
}
