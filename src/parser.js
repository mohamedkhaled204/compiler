import { parse } from "@babel/parser";

export function parseFile(code) {
  return parse(code, {
    sourceType: "module",
    plugins: ["jsx", "typescript"],
  });
}