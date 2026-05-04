#!/usr/bin/env node

import { program } from "commander";
import { compile } from "./compile.js";

program
  .requiredOption("-i, --input <path>", "Input folder")
  .requiredOption("-o, --output <path>", "Output folder")
  .option("-t, --tailwind <path>", "Tailwind config file path")
  .action(async (opts) => {
    await compile(opts.input, opts.output, { tailwindConfig: opts.tailwind });
  });

program.parse();