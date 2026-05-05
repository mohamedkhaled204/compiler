import path from "path";
import { createRequire } from "module";
import fs from "fs-extra";

const TAILWIND_INPUT = "@tailwind base;\n@tailwind components;\n@tailwind utilities;\n";

export async function buildTailwindCSS({ configPath, contentFiles }) {
  if (!configPath) return "";

  const resolvedConfigPath = path.resolve(configPath);
  const exists = await fs.pathExists(resolvedConfigPath);
  if (!exists) {
    throw new Error(`Tailwind config not found: ${resolvedConfigPath}`);
  }

  const configDir = path.dirname(resolvedConfigPath);

  const requireFromConfig = createRequire(path.join(configDir, "package.json"));
  const tailwindcss = loadModule(requireFromConfig, "tailwindcss");
  const tailwindPostcss = loadModule(requireFromConfig, "@tailwindcss/postcss");
  const postcss = loadModule(requireFromConfig, "postcss");

  if (!postcss || (!tailwindcss && !tailwindPostcss)) {
    throw new Error(
      "Tailwind build needs postcss and @tailwindcss/postcss installed in the Next project."
    );
  }

  const useTailwindPostcss = Boolean(tailwindPostcss);
  const tailwindPlugin = useTailwindPostcss
    ? tailwindPostcss.default ?? tailwindPostcss
    : tailwindcss.default ?? tailwindcss;
  const postcssRunner = postcss.default ?? postcss;
  const rawContent = await Promise.all(
    contentFiles.map((file) => fs.readFile(file, "utf-8"))
  );

  const tempFile = path.join(
    configDir,
    `.tailwind-raw-${Date.now()}-${Math.random().toString(36).slice(2)}.tsx`
  );

  await fs.writeFile(tempFile, rawContent.join("\n"));

  try {
    const configForCss = toCssPath(resolvedConfigPath);
    const sourceForCss = toCssPath(tempFile);
    const tailwindInput = `@config "${configForCss}";\n@source "${sourceForCss}";\n${TAILWIND_INPUT}`;
    const pluginOptions = useTailwindPostcss
      ? {}
      : { config: resolvedConfigPath };

    const result = await postcssRunner([tailwindPlugin(pluginOptions)]).process(
      tailwindInput,
      { from: undefined }
    );

    return result.css.trim();
  } finally {
    await fs.remove(tempFile);
  }
}

function toCssPath(value) {
  return String(value).replace(/\\/g, "/").replace(/"/g, "\\\"");
}

function loadModule(requireFromConfig, moduleName) {
  try {
    return requireFromConfig(moduleName);
  } catch (err) {
    return null;
  }
}
