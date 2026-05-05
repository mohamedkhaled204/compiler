import fs from "fs-extra";
import path from "path";
import { parseFile } from "./parser.js";
import { transform } from "./transformer.js";
import { generateCode } from "./generator.js";
import { buildTailwindCSS } from "./tailwind.js";

export async function compile(inputDir, outputDir, options = {}) {
  await fs.ensureDir(outputDir);

  const files = await collectInputFiles(inputDir);

  for (const fullPath of files) {
    const relPath = path.relative(inputDir, fullPath);
    const code = await fs.readFile(fullPath, "utf-8");

    const ast = parseFile(code);
    const transformed = transform(ast);
    const components = transformed.components ?? transformed;
    const hooksUsed = Array.isArray(transformed.hooksUsed)
      ? transformed.hooksUsed
      : collectHooksFromComponents(components);
    const css = options.tailwindConfig
      ? await buildTailwindCSS({
          configPath: options.tailwindConfig,
          contentFiles: [fullPath],
        })
      : "";
    const output = generateCode(components, relPath, {
      css,
      styleId: css ? createStyleId(relPath) : null,
      hooksUsed,
      webComponent: options.webComponent,
      webComponentTag: options.webComponentTag ?? null,
    });

    const outFile = path
      .join(outputDir, relPath)
      .replace(/\.(tsx|jsx)$/i, ".js");
    await fs.ensureDir(path.dirname(outFile));
    await fs.writeFile(outFile, output);

    console.log(`✔ Compiled ${relPath}`);
  }
}

async function collectInputFiles(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      files.push(...(await collectInputFiles(fullPath)));
      continue;
    }

    if (entry.isFile() && /\.(tsx|jsx)$/i.test(entry.name)) {
      files.push(fullPath);
    }
  }

  return files;
}

function createStyleId(relPath) {
  return `tw-${relPath.replace(/[^a-zA-Z0-9-_]/g, "-")}`;
}

function collectHooksFromComponents(components) {
  const hooks = new Set();
  if (!components) return [];
  for (const comp of components) {
    if (!comp || !Array.isArray(comp.hooksUsed)) continue;
    for (const hook of comp.hooksUsed) hooks.add(hook);
  }
  return Array.from(hooks);
}