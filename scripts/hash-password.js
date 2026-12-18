const bcrypt = require("bcryptjs");

function readSecret(prompt) {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY || typeof process.stdin.setRawMode !== "function") {
      reject(new Error("Run this command in an interactive terminal so the password is not echoed."));
      return;
    }
    process.stdout.write(prompt);
    process.stdin.setRawMode(true);
    process.stdin.resume();
    let value = "";
    const cleanup = () => {
      process.stdin.removeListener("data", onData);
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdout.write("\n");
    };
    const onData = (chunk) => {
      const char = chunk.toString("utf8");
      if (char === "\u0003") { cleanup(); reject(new Error("Cancelled.")); return; }
      if (char === "\r" || char === "\n") { cleanup(); resolve(value); return; }
      if (char === "\u007f" || char === "\b") { value = value.slice(0, -1); return; }
      if (!/[\x00-\x1f\x7f]/.test(char)) value += char;
    };
    process.stdin.on("data", onData);
  });
}

(async () => {
  try {
    const first = await readSecret("New admin password (12+ characters): ");
    const second = await readSecret("Confirm admin password: ");
    const bytes = Buffer.byteLength(first, "utf8");
    if (bytes < 12 || bytes > 72) throw new Error("Use a password between 12 and 72 UTF-8 bytes.");
    if (first !== second) throw new Error("Passwords do not match.");
    process.stdout.write(`${await bcrypt.hash(first, 12)}\n`);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
})();
