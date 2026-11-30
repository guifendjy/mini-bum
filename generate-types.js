import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { rollup } from "rollup";
import { dts } from "rollup-plugin-dts";

// Intermediate declarations are implementation details, never package contents.
const output = fs.mkdtempSync(path.join(os.tmpdir(), "minibum-types-"));
const bundled = path.join(output, "bundled");
try {
  execFileSync(
    process.execPath,
    [
      "node_modules/typescript/bin/tsc",
      "src/core/index.js",
      "src/wrapper/index.js",
      "--declaration",
      "--allowJs",
      "--emitDeclarationOnly",
      "--target",
      "ES2022",
      "--module",
      "NodeNext",
      "--moduleResolution",
      "NodeNext",
      "--rootDir",
      "src",
      "--outDir",
      output,
      "--stripInternal",
    ],
    { stdio: "inherit" },
  );
  // Name the types consumers need for annotations without exporting runtime helpers.
  fs.appendFileSync(
    path.join(output, "core/index.d.ts"),
    `
  export type { default as Signal } from '../signal/Signal_instance.js';
  export type { ElementProps } from './element.js';
  export type { FragmentProps } from './fragment.js';
  export type { ListOptions, ListAdoptionOptions } from './listElement.js';
  export type { ConditionalOptions, ConditionalAdoptionOptions, SignalValues } from './conditionalElement.js';
  `,
  );
  const bundle = await rollup({
    input: {
      core: path.join(output, "core/index.d.ts"),
      wrapper: path.join(output, "wrapper/index.d.ts"),
    },
    plugins: [dts()],
    onwarn(warning, warn) {
      if (
        warning.code === "MISSING_EXPORT" ||
        warning.code === "UNRESOLVED_IMPORT"
      ) {
        throw new Error(warning.message);
      }
      warn(warning);
    },
  });
  try {
    await bundle.write({
      dir: bundled,
      entryFileNames: "[name].d.ts",
      chunkFileNames: "public-api.d.ts",
      format: "es",
    });
  } finally {
    await bundle.close();
  }
  // The declaration bundler promotes class re-exports to values. Signal is
  // exposed only as a type; the runtime API creates it through $signal.
  const coreFile = path.join(bundled, "core.d.ts");
  const core = fs.readFileSync(coreFile, "utf8");
  fs.writeFileSync(
    coreFile,
    core.replace(
      /^(export \{[^\n]*?)(\w+(?:\$\d+)? as Signal)(?=[, }])/m,
      "$1type $2",
    ),
  );
  fs.mkdirSync("dist", { recursive: true });
  for (const file of fs.readdirSync("dist")) {
    if (file.endsWith(".d.ts")) fs.rmSync(path.join("dist", file));
  }
  for (const file of fs.readdirSync(bundled)) {
    fs.copyFileSync(path.join(bundled, file), path.join("dist", file));
  }
  fs.rmSync("dist/types", { recursive: true, force: true });
  console.log("Generated bundled public API declarations.");
} finally {
  fs.rmSync(output, { recursive: true, force: true });
}
