#!/usr/bin/env node

import { program } from "commander";
import { compile } from "./compile.js";

program
  .requiredOption("-i, --input <path>", "Input folder")
  .requiredOption("-o, --output <path>", "Output folder")
  .option("-t, --tailwind <path>", "Tailwind config file path")
  .option("-w, --web-component [tag]", "Emit a web component (optional tag name)")
  .action(async (opts) => {
    const webComponent = Boolean(opts.webComponent);
    const webComponentTag = typeof opts.webComponent === "string" ? opts.webComponent : null;
    await compile(opts.input, opts.output, {
      tailwindConfig: opts.tailwind,
      webComponent,
      webComponentTag,
    });
  });

program.parse();