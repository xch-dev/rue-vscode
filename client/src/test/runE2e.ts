import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { runTests } from "@vscode/test-electron";

/**
 * Runs the tests in `e2e` inside of VS Code, on a copy of the test project. The server is the
 * `rue-lsp` on the `PATH` unless `RUE_LSP` is set. VS Code is downloaded unless `VSCODE_PATH` is
 * set, and `VSCODE_VERSION` says which version to download.
 */
async function main() {
  const root = path.resolve(__dirname, "../../..");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "rue-e2e-"));
  const project = path.join(directory, "project");

  try {
    fs.cpSync(path.join(root, "client/testFixture/project"), project, {
      recursive: true,
    });

    await runTests({
      extensionDevelopmentPath: root,
      extensionTestsPath: path.join(__dirname, "e2e"),
      vscodeExecutablePath: process.env.VSCODE_PATH,
      version: process.env.VSCODE_VERSION,
      extensionTestsEnv: {
        // The tests start without a server, and then set where it is
        SERVER_PATH: path.join(directory, "missing-rue-lsp"),
      },
      launchArgs: [
        project,
        "--disable-extensions",
        "--disable-workspace-trust",
        `--user-data-dir=${path.join(directory, "user")}`,
      ],
    });
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
